import Combine
import MeeshySDK
import XCTest
@testable import Meeshy

/// #23812 — l'émetteur du partage de position en direct dans une conversation : ce qui part, à quel grain, à quel
/// rythme, et quand il s'arrête.
@MainActor
final class ConversationLiveLocationSharerTests: XCTestCase {

    private final class Clock {
        var now = Date(timeIntervalSince1970: 1_797_238_800)
        func advance(_ seconds: TimeInterval) { now = now.addingTimeInterval(seconds) }
    }

    private final class Box<Value> {
        var value: Value
        init(_ value: Value) { self.value = value }
    }

    private struct SUT {
        let sharer: ConversationLiveLocationSharer
        let fixes: FakeSharedLocationFixSource
        let battery: FakeLiveShareBattery
        let sender: RecordingLiveLocationSender
        let wakes: FakeSharedLocationWakeScheduler
        let clock: Clock
        let precision: Box<LocationPrecision>
        let account: Box<String?>
        let accountChanges: PassthroughSubject<Void, Never>
        let endings: PassthroughSubject<LiveLocationShareEnding, Never>
        let disconnections: PassthroughSubject<Void, Never>
    }

    private func makeSUT(
        precision: LocationPrecision = .exact,
        network: NetworkCondition = .wifi,
        reading: BatteryReading? = BatteryReading(level: 87, charging: false, lowPower: false)
    ) -> SUT {
        let fixes = FakeSharedLocationFixSource()
        let battery = FakeLiveShareBattery(reading: reading)
        let sender = RecordingLiveLocationSender()
        let wakes = FakeSharedLocationWakeScheduler()
        let clock = Clock()
        let chosen = Box(precision)
        let account = Box<String?>("u1")
        let accountChanges = PassthroughSubject<Void, Never>()
        let endings = PassthroughSubject<LiveLocationShareEnding, Never>()
        let disconnections = PassthroughSubject<Void, Never>()
        let sharer = ConversationLiveLocationSharer(
            fixes: fixes,
            battery: battery,
            network: { network },
            sender: sender,
            precision: { chosen.value },
            currentAccount: { account.value },
            accountChanges: accountChanges.eraseToAnyPublisher(),
            endings: endings.eraseToAnyPublisher(),
            disconnections: disconnections.eraseToAnyPublisher(),
            wakes: wakes,
            now: { clock.now }
        )
        return SUT(sharer: sharer, fixes: fixes, battery: battery, sender: sender, wakes: wakes, clock: clock,
                   precision: chosen, account: account, accountChanges: accountChanges, endings: endings,
                   disconnections: disconnections)
    }

    private func fix(_ latitude: Double, _ longitude: Double, accuracy: Double? = 12) -> SharedLocationFix {
        SharedLocationFix(latitude: latitude, longitude: longitude, accuracy: accuracy)!
    }

    private func drain() async {
        for _ in 0..<200 { await Task.yield() }
    }

    /// Attend que `count` accusés soient retenus, sans dépendre d'un nombre de tours fixe.
    private func awaitHeld(_ sut: SUT, count: Int, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<10_000 where sut.sender.heldCount < count { await Task.yield() }
        XCTAssertEqual(sut.sender.heldCount, count, "accusés retenus", file: file, line: line)
    }

    private func updates(_ sut: SUT) -> Int {
        sut.sender.calls.filter { if case .update = $0 { return true }; return false }.count
    }

    private func move(_ sut: SUT, to fix: SharedLocationFix, after seconds: TimeInterval) async {
        sut.clock.advance(seconds)
        sut.fixes.subject.send(fix)
        await drain()
    }

    // MARK: - Démarrer

    func test_start_withAFix_publishesTheFirstPointWithThePhoneState() async {
        let sut = makeSUT()

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        XCTAssertEqual(outcome, .started)
        XCTAssertEqual(sut.sender.calls, [
            .start("c1", latitude: 48.85, longitude: 2.35, durationMinutes: 30,
                   device: LiveDeviceState(battery: 85, charging: false, network: .wifi))
        ])
        XCTAssertTrue(sut.fixes.isFollowing)
        XCTAssertTrue(sut.battery.monitoringEnabled)
    }

    func test_start_recordsTheShareUntilItsDeadline() async {
        let sut = makeSUT()

        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        let share = sut.sharer.shares["c1"]
        XCTAssertEqual(share?.durationMinutes, 30)
        XCTAssertEqual(share?.expiresAt, sut.clock.now.addingTimeInterval(1_800))
        XCTAssertEqual(sut.wakes.delays, [1_800])
    }

    func test_start_locationDenied_sendsNothingAndFollowsNothing() async {
        let sut = makeSUT()
        sut.fixes.result = .denied

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 15, isEndToEnd: false)

        XCTAssertEqual(outcome, .locationDenied)
        XCTAssertTrue(sut.sender.calls.isEmpty)
        XCTAssertFalse(sut.fixes.isFollowing)
        XCTAssertNil(sut.sharer.shares["c1"])
    }

    func test_start_locationUnavailable_saysSo() async {
        let sut = makeSUT()
        sut.fixes.result = .unavailable

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 15, isEndToEnd: false)

        XCTAssertEqual(outcome, .locationUnavailable)
        XCTAssertTrue(sut.sender.calls.isEmpty)
    }

    func test_start_withoutABatteryReading_publishesTheNetworkAlone() async {
        let sut = makeSUT(network: .badCellular, reading: nil)

        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15, isEndToEnd: false)

        XCTAssertEqual(sut.sender.calls.first?.device, LiveDeviceState(network: .cellular))
    }

    // MARK: - Précision

    func test_start_atCityPrecision_neverRevealsTheStreet() async {
        let sut = makeSUT(precision: .city)
        sut.fixes.result = .fix(fix(45.764, 4.835))

        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15, isEndToEnd: false)

        XCTAssertEqual(sut.sender.calls.first?.latitude, 45.8)
        XCTAssertEqual(sut.sender.calls.first?.longitude, 4.8)
    }

    func test_update_atCoarsePrecision_dropsTheReadingAccuracy() async {
        let sut = makeSUT(precision: .neighborhood)
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15, isEndToEnd: false)

        await move(sut, to: fix(48.95, 2.45, accuracy: 8), after: 10)

        XCTAssertEqual(sut.sender.calls.last, .update("c1", latitude: 48.95, longitude: 2.45, accuracy: nil,
                                                      device: LiveDeviceState(battery: 85, charging: false, network: .wifi)))
    }

    // MARK: - Rythme

    func test_update_movedFarEnough_afterTheMinimumInterval_isSent() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        await move(sut, to: fix(48.851, 2.35, accuracy: 9), after: 6)

        XCTAssertEqual(sut.sender.calls.last, .update("c1", latitude: 48.851, longitude: 2.35, accuracy: 9,
                                                      device: LiveDeviceState(battery: 85, charging: false, network: .wifi)))
    }

    func test_update_tooSoon_isHeldBack() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        await move(sut, to: fix(48.851, 2.35), after: 2)

        XCTAssertEqual(sut.sender.calls.count, 1)
    }

    func test_update_gpsNoise_isHeldBack_untilTheHeartbeat() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        await move(sut, to: fix(48.85009, 2.35), after: 30)
        XCTAssertEqual(sut.sender.calls.count, 1)

        await move(sut, to: fix(48.85009, 2.35), after: 100)
        XCTAssertEqual(sut.sender.calls.count, 2)
    }

    func test_update_carriesThePhoneStateAsItIsNow() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.battery.reading = BatteryReading(level: 41, charging: true, lowPower: false)

        await move(sut, to: fix(48.86, 2.35), after: 10)

        XCTAssertEqual(sut.sender.calls.last?.device, LiveDeviceState(battery: 40, charging: true, network: .wifi))
    }

    // MARK: - Fin

    func test_deadline_stopsTheShareAndReleasesTheDevice() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15, isEndToEnd: false)

        await sut.wakes.fireLast()

        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
        XCTAssertNil(sut.sharer.shares["c1"])
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_stop_oneOfTwoShares_keepsFollowingForTheOther() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15, isEndToEnd: false)
        _ = await sut.sharer.start(conversationId: "c2", durationMinutes: 15, isEndToEnd: false)

        sut.sharer.stop(conversationId: "c1")
        XCTAssertTrue(sut.fixes.isFollowing)

        await move(sut, to: fix(48.86, 2.35), after: 10)
        XCTAssertEqual(sut.sender.calls.last?.conversationId, "c2")

        sut.sharer.stop(conversationId: "c2")
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_stop_withoutAShare_sendsNothing() {
        let sut = makeSUT()

        sut.sharer.stop(conversationId: "c1")

        XCTAssertTrue(sut.sender.calls.isEmpty)
    }

    func test_afterStop_aNewPointIsNotPublished() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15, isEndToEnd: false)
        sut.sharer.stop(conversationId: "c1")

        await move(sut, to: fix(48.9, 2.4), after: 10)

        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
    }

    // MARK: - Ce que la passerelle décide

    func test_start_inAnEndToEndConversation_neverAsksTheDeviceNorSendsAnything() async {
        let sut = makeSUT()

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: true)

        XCTAssertEqual(outcome, .endToEndEncrypted)
        XCTAssertEqual(sut.fixes.asks, 0)
        XCTAssertTrue(sut.sender.calls.isEmpty)
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_start_refusedByTheGateway_followsNothingAndSaysWhy() async {
        let sut = makeSUT()
        sut.sender.verdict = .refused(code: "E2EE_PLAINTEXT_REFUSED")

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        XCTAssertEqual(outcome, .refused(code: "E2EE_PLAINTEXT_REFUSED"))
        XCTAssertFalse(sut.fixes.isFollowing)
        XCTAssertNil(sut.sharer.shares["c1"])
        XCTAssertTrue(sut.wakes.delays.isEmpty)
    }

    func test_start_offline_followsNothing() async {
        let sut = makeSUT()
        sut.sender.verdict = .offline

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        XCTAssertEqual(outcome, .offline)
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_start_unconfirmed_stopsByCaution() async {
        let sut = makeSUT()
        sut.sender.verdict = .unconfirmed

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        XCTAssertEqual(outcome, .unconfirmed)
        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
        XCTAssertFalse(sut.fixes.isFollowing)
        XCTAssertNil(sut.sharer.shares["c1"])
    }

    // MARK: - Un arrêt pendant le démarrage

    func test_stop_whileTheDeviceLooksForItsPosition_winsOverTheStart() async {
        let sut = makeSUT()
        let sharer = sut.sharer
        sut.fixes.onAsk = { sharer.stop(conversationId: "c1") }

        let outcome = await sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        XCTAssertEqual(outcome, .cancelled)
        XCTAssertTrue(sut.sender.calls.isEmpty)
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_stop_whileTheGatewayAnswers_closesWhatItOpened() async {
        let sut = makeSUT()
        let sharer = sut.sharer
        sut.sender.beforeVerdict = { sharer.stop(conversationId: "c1") }

        let outcome = await sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        XCTAssertEqual(outcome, .cancelled)
        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
        XCTAssertNil(sut.sharer.shares["c1"])
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    // MARK: - La précision du partage

    func test_update_afterThePreferenceLoosens_keepsTheSharePrecision() async {
        let sut = makeSUT(precision: .city)
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.precision.value = .exact

        await move(sut, to: fix(46.012_345, 4.835_659, accuracy: 8), after: 10)

        XCTAssertEqual(sut.sender.calls.last, .update("c1", latitude: 46.0, longitude: 4.8, accuracy: nil,
                                                      device: LiveDeviceState(battery: 85, charging: false, network: .wifi)))
    }

    func test_update_afterThePreferenceTightens_appliesTheCoarserGrain() async {
        let sut = makeSUT(precision: .exact)
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.precision.value = .city

        await move(sut, to: fix(45.764_123, 4.835_659, accuracy: 8), after: 10)

        XCTAssertEqual(sut.sender.calls.last, .update("c1", latitude: 45.8, longitude: 4.8, accuracy: nil,
                                                      device: LiveDeviceState(battery: 85, charging: false, network: .wifi)))
    }

    func test_update_noiseAcrossARoundingBoundary_keepsThePublishedCell() async {
        let sut = makeSUT(precision: .around)
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        await move(sut, to: fix(48.850_6, 2.350_6), after: 10)
        XCTAssertEqual(sut.sender.calls.count, 1)

        await move(sut, to: fix(48.850_6, 2.350_6), after: 120)
        XCTAssertEqual(sut.sender.calls.last?.latitude, 48.85)
        XCTAssertEqual(sut.sender.calls.last?.longitude, 2.35)
    }

    // MARK: - Le compte

    func test_accountChange_abandonsEverythingWithoutEmittingForTheNextAccount() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        sut.account.value = "u2"
        sut.accountChanges.send(())
        await drain()

        XCTAssertTrue(sut.sharer.shares.isEmpty)
        XCTAssertFalse(sut.fixes.isFollowing)
        XCTAssertEqual(sut.sender.calls.count, 1)
    }

    func test_aPointAfterTheAccountLeft_isNotPublished() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.account.value = "u2"

        await move(sut, to: fix(48.9, 2.4), after: 10)

        XCTAssertEqual(sut.sender.calls.count, 1)
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    // MARK: - La batterie

    func test_update_afterAnotherReaderTurnedMonitoringOff_stillCarriesTheBattery() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.battery.disableMonitoring()

        await move(sut, to: fix(48.86, 2.35), after: 10)

        XCTAssertTrue(sut.battery.monitoringEnabled)
        XCTAssertEqual(sut.sender.calls.last?.device, LiveDeviceState(battery: 85, charging: false, network: .wifi))
    }

    // MARK: - Deux démarrages (#23861)

    func test_aSecondStart_whileTheFirstAwaitsItsAck_isNeverClosedByTheFirst() async {
        let sut = makeSUT()
        let sharer = sut.sharer
        sut.sender.holdsVerdicts = true
        let first = Task { await sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false) }
        await awaitHeld(sut, count: 1)
        let second = Task { await sharer.start(conversationId: "c1", durationMinutes: 60, isEndToEnd: false) }
        await drain()
        XCTAssertEqual(sut.sender.calls.count, 1, "le second n'émet qu'une fois le premier conclu")

        sut.sender.releaseVerdict()
        await awaitHeld(sut, count: 1)
        sut.sender.releaseVerdict()
        let outcomes = (await first.value, await second.value)

        XCTAssertEqual(outcomes.0, .started)
        XCTAssertEqual(outcomes.1, .started)
        XCTAssertFalse(sut.sender.calls.contains(.stop("c1")))
        XCTAssertEqual(sut.sender.calls.count, 2)
        XCTAssertEqual(sharer.shares["c1"]?.durationMinutes, 60)
        XCTAssertTrue(sut.fixes.isFollowing)
    }

    func test_theOldDeadline_duringARenewal_neitherCancelsItNorClosesItsSession() async {
        let sut = makeSUT()
        let sharer = sut.sharer
        _ = await sharer.start(conversationId: "c1", durationMinutes: 15, isEndToEnd: false)
        sut.sender.holdsVerdicts = true
        let renewal = Task { await sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false) }
        await awaitHeld(sut, count: 1)

        await sut.wakes.fireLast()
        sut.sender.releaseVerdict()
        let outcome = await renewal.value

        XCTAssertEqual(outcome, .started)
        XCTAssertFalse(sut.sender.calls.contains(.stop("c1")))
        XCTAssertEqual(sharer.shares["c1"]?.durationMinutes, 30)
        XCTAssertTrue(sut.fixes.isFollowing)
    }

    func test_aRefusedReplacement_endsTheShareItWasReplacing() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.sender.verdict = .refused(code: "E2EE_PLAINTEXT_REFUSED")

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 60, isEndToEnd: false)

        XCTAssertEqual(outcome, .refused(code: "E2EE_PLAINTEXT_REFUSED"))
        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
        XCTAssertNil(sut.sharer.shares["c1"])
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_aTightenedPrecision_staysTightenedWhenThePreferenceLoosensAgain() async {
        let sut = makeSUT(precision: .exact)
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.precision.value = .city
        await move(sut, to: fix(45.764_123, 4.835_659), after: 10)
        sut.precision.value = .exact

        await move(sut, to: fix(46.012_345, 4.635_659, accuracy: 8), after: 10)

        XCTAssertEqual(sut.sharer.shares["c1"]?.precision, .city)
        XCTAssertEqual(sut.sender.calls.last, .update("c1", latitude: 46.0, longitude: 4.6, accuracy: nil,
                                                      device: LiveDeviceState(battery: 85, charging: false, network: .wifi)))
    }

    // MARK: - Le compte change pendant le démarrage

    func test_anAccountChange_whileTheDeviceLooksForItsPosition_sendsNothing() async {
        let sut = makeSUT()
        let account = sut.account
        sut.fixes.onAsk = { account.value = "u2" }

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        XCTAssertEqual(outcome, .cancelled)
        XCTAssertTrue(sut.sender.calls.isEmpty)
    }

    func test_anAccountChange_whileTheGatewayAnswers_emitsNothingForTheNextAccount() async {
        let sut = makeSUT()
        let sharer = sut.sharer
        sut.sender.holdsVerdicts = true
        let start = Task { await sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false) }
        await awaitHeld(sut, count: 1)

        sut.account.value = "u2"
        sut.sender.releaseVerdict()
        let outcome = await start.value

        XCTAssertEqual(outcome, .cancelled)
        XCTAssertEqual(sut.sender.calls.count, 1)
        XCTAssertNil(sharer.shares["c1"])
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    // MARK: - Ce que la passerelle décide en cours de partage (#23862)

    func test_aServerStopNamingMe_endsTheShareAndClosesWhatTheGatewayMightStillHold() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        sut.endings.send(.stopped(conversationId: "c1", userId: "u1"))
        await move(sut, to: fix(48.9, 2.4), after: 10)

        XCTAssertNil(sut.sharer.shares["c1"])
        XCTAssertFalse(sut.fixes.isFollowing)
        XCTAssertEqual(sut.sender.calls.count, 2)
        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
    }

    func test_aStaleServerStop_afterANewerAck_closesTheNewSessionToo() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 60, isEndToEnd: false)

        sut.endings.send(.stopped(conversationId: "c1", userId: "u1"))
        await move(sut, to: fix(48.9, 2.4), after: 10)

        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
        XCTAssertEqual(updates(sut), 0)
        XCTAssertNil(sut.sharer.shares["c1"])
    }

    func test_aServerStopDuringARenewal_emitsASecondStopAtTheRenewalAck() async {
        let sut = makeSUT()
        let sharer = sut.sharer
        _ = await sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.sender.holdsVerdicts = true
        let renewal = Task { await sharer.start(conversationId: "c1", durationMinutes: 60, isEndToEnd: false) }
        await awaitHeld(sut, count: 1)

        sut.endings.send(.stopped(conversationId: "c1", userId: "u1"))
        let stopsBeforeAck = sut.sender.calls.filter { $0 == .stop("c1") }.count
        sut.sender.releaseVerdict()
        let outcome = await renewal.value

        XCTAssertEqual(outcome, .cancelled)
        XCTAssertEqual(stopsBeforeAck, 1)
        XCTAssertEqual(sut.sender.calls.filter { $0 == .stop("c1") }.count, 2, "l'accusé referme ce que le renouvellement ouvrait")
        XCTAssertNil(sharer.shares["c1"])
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_aRenewalWithdrawnByAStop_thenARefusedRestart_leavesNothingShared() async {
        let sut = makeSUT()
        let sharer = sut.sharer
        _ = await sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.sender.holdsVerdicts = true
        let renewal = Task { await sharer.start(conversationId: "c1", durationMinutes: 60, isEndToEnd: false) }
        await awaitHeld(sut, count: 1)

        sharer.stop(conversationId: "c1")
        let restart = Task { await sharer.start(conversationId: "c1", durationMinutes: 15, isEndToEnd: false) }
        await drain()
        sut.sender.releaseVerdict()
        await awaitHeld(sut, count: 1)
        sut.sender.verdict = .refused(code: nil)
        sut.sender.releaseVerdict()
        let outcomes = (await renewal.value, await restart.value)
        await move(sut, to: fix(48.9, 2.4), after: 10)

        XCTAssertEqual(outcomes.0, .cancelled, "retiré par l'arrêt, il ne renaît pas en « remplacé »")
        XCTAssertEqual(outcomes.1, .refused(code: nil))
        XCTAssertNil(sharer.shares["c1"])
        XCTAssertFalse(sut.fixes.isFollowing)
        XCTAssertEqual(updates(sut), 0)
    }

    func test_anEndToEndStart_locksTheConversationForAStaleCaller() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: true)

        let again = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        XCTAssertEqual(again, .endToEndEncrypted)
        XCTAssertTrue(sut.sender.calls.isEmpty)
    }

    func test_aServerStopNamingSomeoneElse_keepsMyShare() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        sut.endings.send(.stopped(conversationId: "c1", userId: "u9"))

        XCTAssertNotNil(sut.sharer.shares["c1"])
        XCTAssertTrue(sut.fixes.isFollowing)
    }

    func test_aConversationTurningEndToEnd_stopsTheShareAndRefusesTheNextStart() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        sut.endings.send(.encrypted(conversationId: "c1"))
        await move(sut, to: fix(48.9, 2.4), after: 10)
        let again = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
        XCTAssertEqual(sut.sender.calls.filter { if case .update = $0 { return true }; return false }.count, 0)
        XCTAssertEqual(again, .endToEndEncrypted)
        XCTAssertEqual(sut.fixes.asks, 1)
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_aConversationTurningEndToEnd_whileTheGatewayAnswers_closesWhatItOpened() async {
        let sut = makeSUT()
        let sharer = sut.sharer
        sut.sender.holdsVerdicts = true
        let start = Task { await sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false) }
        await awaitHeld(sut, count: 1)

        sut.endings.send(.encrypted(conversationId: "c1"))
        sut.sender.releaseVerdict()
        let outcome = await start.value

        XCTAssertEqual(outcome, .cancelled)
        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
        XCTAssertNil(sharer.shares["c1"])
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_aPlaintextRefusal_locksTheConversationAsEncrypted() async {
        let sut = makeSUT()
        sut.sender.verdict = .refused(code: EndToEndSendGate.serverPlaintextRefusalCode)
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.sender.verdict = .started

        let again = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        XCTAssertEqual(again, .endToEndEncrypted)
        XCTAssertEqual(sut.fixes.asks, 1)
        XCTAssertEqual(sut.sender.calls.count, 1)
    }

    func test_anEndToEndStart_overAnExistingShare_stopsIt() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: true)

        XCTAssertEqual(outcome, .endToEndEncrypted)
        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
        XCTAssertNil(sut.sharer.shares["c1"])
    }

    // MARK: - Un renouvellement refusé ou hors ligne

    func test_aTransientRefusal_ofARenewal_keepsTheHealthyShare() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.sender.verdict = .refused(code: nil)

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 60, isEndToEnd: false)

        XCTAssertEqual(outcome, .refused(code: nil))
        XCTAssertFalse(sut.sender.calls.contains(.stop("c1")))
        XCTAssertEqual(sut.sharer.shares["c1"]?.durationMinutes, 30)
        XCTAssertTrue(sut.fixes.isFollowing)
    }

    func test_aCodedRefusal_ofARenewal_endsTheShare() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.sender.verdict = .refused(code: "GLOBAL_ADULTS_ONLY")

        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 60, isEndToEnd: false)

        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
        XCTAssertNil(sut.sharer.shares["c1"])
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_anOfflineRenewal_keepsTheShare() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.sender.verdict = .offline

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 60, isEndToEnd: false)

        XCTAssertEqual(outcome, .offline)
        XCTAssertEqual(sut.sharer.shares["c1"]?.durationMinutes, 30)
        XCTAssertTrue(sut.fixes.isFollowing)
    }

    func test_aRenewal_keepsTheTightenedPrecision() async {
        let sut = makeSUT(precision: .exact)
        sut.fixes.result = .fix(fix(45.764_123, 4.835_659))
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.precision.value = .city
        await move(sut, to: fix(45.764_123, 4.835_659), after: 10)
        sut.precision.value = .exact

        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 60, isEndToEnd: false)

        XCTAssertEqual(sut.sharer.shares["c1"]?.precision, .city)
        XCTAssertEqual(sut.sender.calls.last?.latitude, 45.8)
        XCTAssertEqual(sut.sender.calls.last?.longitude, 4.8)
    }

    // MARK: - La socket perdue

    func test_aLostSocket_endsEveryShareWithoutPublishingAgain() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)

        sut.disconnections.send(())
        await move(sut, to: fix(48.9, 2.4), after: 10)

        XCTAssertTrue(sut.sharer.shares.isEmpty)
        XCTAssertFalse(sut.fixes.isFollowing)
        XCTAssertEqual(sut.sender.calls.count, 1)
    }

    func test_aLostSocket_whileTheGatewayAnswers_closesWhatItOpened() async {
        let sut = makeSUT()
        let sharer = sut.sharer
        sut.sender.holdsVerdicts = true
        let start = Task { await sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false) }
        await awaitHeld(sut, count: 1)

        sut.disconnections.send(())
        await drain()
        sut.sender.releaseVerdict()
        let outcome = await start.value

        XCTAssertEqual(outcome, .cancelled)
        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
        XCTAssertNil(sharer.shares["c1"])
    }

    // MARK: - Le compte suivant

    func test_aStartByTheNextAccount_survivesTheLateAccountChange() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30, isEndToEnd: false)
        sut.account.value = "u2"

        let outcome = await sut.sharer.start(conversationId: "c2", durationMinutes: 30, isEndToEnd: false)
        sut.accountChanges.send(())
        await drain()

        XCTAssertEqual(outcome, .started)
        XCTAssertNil(sut.sharer.shares["c1"])
        XCTAssertNotNil(sut.sharer.shares["c2"])
        XCTAssertTrue(sut.fixes.isFollowing)
    }
}

// MARK: - Doubles

@MainActor
final class FakeLiveShareBattery: BatteryDeviceReading {
    var isTrackable = true
    var deviceLabel: String? = "iPhone"
    var reading: BatteryReading?
    private(set) var monitoringEnabled = false
    let subject = PassthroughSubject<Void, Never>()

    nonisolated deinit {}

    init(reading: BatteryReading?) {
        self.reading = reading
    }

    func enableMonitoring() { monitoringEnabled = true }
    func disableMonitoring() { monitoringEnabled = false }
    func currentReading() -> BatteryReading? { monitoringEnabled ? reading : nil }
    var changes: AnyPublisher<Void, Never> { subject.eraseToAnyPublisher() }
}

final class RecordingLiveLocationSender: LocationServiceProviding, @unchecked Sendable {
    enum Call: Equatable {
        case start(String, latitude: Double, longitude: Double, durationMinutes: Int, device: LiveDeviceState?)
        case update(String, latitude: Double, longitude: Double, accuracy: Double?, device: LiveDeviceState?)
        case stop(String)

        var conversationId: String {
            switch self {
            case .start(let id, _, _, _, _), .update(let id, _, _, _, _), .stop(let id): return id
            }
        }

        var latitude: Double? {
            switch self {
            case .start(_, let latitude, _, _, _), .update(_, let latitude, _, _, _): return latitude
            case .stop: return nil
            }
        }

        var longitude: Double? {
            switch self {
            case .start(_, _, let longitude, _, _), .update(_, _, let longitude, _, _): return longitude
            case .stop: return nil
            }
        }

        var device: LiveDeviceState? {
            switch self {
            case .start(_, _, _, _, let device), .update(_, _, _, _, let device): return device
            case .stop: return nil
            }
        }
    }

    let liveLocationStarted = PassthroughSubject<LiveLocationStartedEvent, Never>()
    let liveLocationUpdated = PassthroughSubject<LiveLocationUpdatedEvent, Never>()
    let liveLocationStopped = PassthroughSubject<LiveLocationStoppedEvent, Never>()
    private(set) var calls: [Call] = []
    var verdict: LiveLocationStartVerdict = .started
    /// Ce qui se passe pendant que la passerelle répond.
    var beforeVerdict: (@MainActor @Sendable () -> Void)?
    /// Retient chaque accusé jusqu'à `releaseVerdict()`, dans l'ordre des démarrages.
    var holdsVerdicts = false
    private var held: [CheckedContinuation<Void, Never>] = []
    var heldCount: Int { held.count }

    /// Rend le plus ancien accusé retenu ; n'en retenir aucun est une erreur du témoin, pas une attente.
    func releaseVerdict(file: StaticString = #filePath, line: UInt = #line) {
        guard !held.isEmpty else {
            XCTFail("aucun accusé retenu à rendre", file: file, line: line)
            return
        }
        held.removeFirst().resume()
    }

    func startLiveLocation(conversationId: String, latitude: Double, longitude: Double, durationMinutes: Int,
                           device: LiveDeviceState?) {
        calls.append(.start(conversationId, latitude: latitude, longitude: longitude,
                            durationMinutes: durationMinutes, device: device))
    }

    func updateLiveLocation(conversationId: String, latitude: Double, longitude: Double, altitude: Double?,
                            accuracy: Double?, speed: Double?, heading: Double?, device: LiveDeviceState?) {
        calls.append(.update(conversationId, latitude: latitude, longitude: longitude, accuracy: accuracy, device: device))
    }

    func stopLiveLocation(conversationId: String) {
        calls.append(.stop(conversationId))
    }

    func startLiveLocationConfirmed(conversationId: String, latitude: Double, longitude: Double, durationMinutes: Int,
                                    device: LiveDeviceState?) async -> LiveLocationStartVerdict {
        calls.append(.start(conversationId, latitude: latitude, longitude: longitude,
                            durationMinutes: durationMinutes, device: device))
        if let hook = beforeVerdict { await hook() }
        if holdsVerdicts { await withCheckedContinuation { held.append($0) } }
        return verdict
    }
}
