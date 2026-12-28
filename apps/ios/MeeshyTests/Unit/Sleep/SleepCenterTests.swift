import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// Le sommeil déduit sur iOS (#18740), les deux rôles : le PROCHE tient l'état servi (remplacé, jamais fusionné ; retiré
/// par `cleared`) et fait passer l'annonce d'un réveil dans la SyncPill sans jamais la ranger ; l'ÉMETTEUR, derrière son
/// accord global seulement, range au journal de l'appareil ce qu'il observe et rapporte un par un les passages déduits.
/// Mon propre état ne m'est jamais montré.
@MainActor
final class SleepCenterTests: XCTestCase {

    private static let paris: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Paris")!
        return calendar
    }()

    private func at(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
        Self.paris.date(from: DateComponents(year: 2026, month: 11, day: day, hour: hour, minute: minute))!
    }

    @MainActor
    private final class Session {
        var viewer: String?
        var isCharging: Bool? = true
        var now: Date
        init(viewer: String?, now: Date) {
            self.viewer = viewer
            self.now = now
        }
    }

    @MainActor
    private final class MemoryCacheOwner: SleepCacheOwnerStoring {
        var owner: String?
        init(_ owner: String?) { self.owner = owner }
        nonisolated deinit {}
    }

    private struct Rig {
        let sut: SleepCenter
        let store: SleepStateStore
        let feed: CloseOneAnnouncerSpy
        let consent: SleepConsentStore
        let service: MockSleepService
        let journal: MemorySleepJournal
        let session: Session
        let becameActive: PassthroughSubject<Void, Never>
        let wentInactive: PassthroughSubject<Void, Never>
        let connected: PassthroughSubject<Bool, Never>
    }

    private func makeSUT(
        viewer: String? = "me",
        consented: Bool = true,
        names: [String: String] = ["peer": "Awa"],
        cacheOwner: String? = "me"
    ) -> Rig {
        let session = Session(viewer: viewer, now: at(19, 23))
        let store = SleepStateStore(persistence: MemorySleepStatePersistence(), now: { session.now })
        let feed = CloseOneAnnouncerSpy()
        let consent = SleepConsentStore(settings: consented ? MockSleepService.consented : MockSleepService.unconsented)
        let service = MockSleepService()
        let journal = MemorySleepJournal()
        let becameActive = PassthroughSubject<Void, Never>()
        let wentInactive = PassthroughSubject<Void, Never>()
        let connected = PassthroughSubject<Bool, Never>()
        let sut = SleepCenter(
            store: store, announcer: feed, consent: consent, service: service, journal: journal,
            viewerId: { session.viewer },
            displayName: { names[$0] },
            isCharging: { session.isCharging },
            now: { session.now },
            calendar: { Self.paris },
            updatedEvents: Empty().eraseToAnyPublisher(),
            clearedEvents: Empty().eraseToAnyPublisher(),
            becameActive: becameActive.eraseToAnyPublisher(),
            wentInactive: wentInactive.eraseToAnyPublisher(),
            chargeChanges: Empty().eraseToAnyPublisher(),
            connected: connected.eraseToAnyPublisher(),
            cacheOwner: MemoryCacheOwner(cacheOwner)
        )
        return Rig(sut: sut, store: store, feed: feed, consent: consent, service: service, journal: journal,
                   session: session, becameActive: becameActive, wentInactive: wentInactive, connected: connected)
    }

    private func state(_ userId: String = "peer", _ value: SleepStateValue, since: Date) -> SleepState {
        SleepState(userId: userId, state: value, since: since, source: .inferred, expiresAt: since.addingTimeInterval(12 * 3_600))
    }

    private func updated(_ value: SleepStateValue, since: Date, woke: Bool, from userId: String = "peer") -> SleepUpdated {
        SleepUpdated(userId: userId, state: state(userId, value, since: since),
                     announcement: woke ? SleepAnnouncement(kind: .woke, at: since) : nil)
    }

    /// La nuit vue par l'appareil : en charge et en arrière-plan à 23 h, de retour au premier plan à 7 h 05.
    private func liveTheNight(_ rig: Rig) async {
        rig.session.now = at(19, 23)
        await rig.sut.deviceWentInactive()
        rig.session.now = at(20, 7, 5)
        await rig.sut.deviceBecameActive()
    }

    // MARK: - Le Proche

    func test_receiveUpdated_withoutAnnouncement_holdsTheState_andAnnouncesNothing() async {
        let rig = makeSUT()
        await rig.sut.receive(updated(.asleep, since: at(19, 23, 40), woke: false))
        XCTAssertEqual(rig.store.state(for: "peer")?.state, .asleep)
        XCTAssertTrue(rig.feed.toasts.isEmpty)
    }

    func test_receiveUpdated_aWake_saysItInTheSyncPill_withTheWakeTime() async {
        let rig = makeSUT()
        rig.session.now = at(20, 7, 6)
        await rig.sut.receive(updated(.awake, since: at(20, 7, 5), woke: true))
        XCTAssertEqual(rig.feed.toasts.map(\.label), [SleepWording.pillLabel(name: "Awa", wokeAt: at(20, 7, 5))])
        XCTAssertEqual(rig.feed.toasts.first?.destination, .profile)
        XCTAssertEqual(rig.store.state(for: "peer")?.state, .awake)
    }

    func test_receiveUpdated_anUnknownName_saysSomeoneClose() async {
        let rig = makeSUT(names: [:])
        rig.session.now = at(20, 7, 6)
        await rig.sut.receive(updated(.awake, since: at(20, 7, 5), woke: true))
        XCTAssertEqual(rig.feed.toasts.first?.label, SleepWording.pillLabel(name: nil, wokeAt: at(20, 7, 5)))
    }

    func test_receiveUpdated_aWakeAnnouncementOnAnAsleepState_announcesNothing() async {
        let rig = makeSUT()
        await rig.sut.receive(updated(.asleep, since: at(19, 23, 40), woke: true))
        XCTAssertTrue(rig.feed.toasts.isEmpty)
    }

    func test_onePillPerPerson_theLatestReplacesThePrevious() async {
        let rig = makeSUT()
        rig.session.now = at(20, 7, 6)
        await rig.sut.receive(updated(.awake, since: at(20, 7, 5), woke: true))
        await rig.sut.receive(updated(.awake, since: at(20, 7, 6), woke: true))
        XCTAssertEqual(rig.feed.toasts.last?.label, SleepWording.pillLabel(name: "Awa", wokeAt: at(20, 7, 6)),
                       "le toast de l'app n'en montre qu'un : le dernier réveil annoncé est celui qu'on lit")
    }

    func test_receiveCleared_removesTheState() async {
        let rig = makeSUT()
        await rig.sut.receive(updated(.asleep, since: at(19, 23, 40), woke: false))
        await rig.sut.receive(SleepCleared(userId: "peer"))
        XCTAssertNil(rig.store.state(for: "peer"))
    }

    func test_myOwnState_isNeverShownToMe() async {
        let rig = makeSUT(viewer: "me")
        await rig.sut.receive(updated(.awake, since: at(19, 23), woke: true, from: "me"))
        XCTAssertNil(rig.store.state(for: "me"))
        XCTAssertTrue(rig.feed.toasts.isEmpty)
    }

    func test_catchUp_theSnapshotIsTheTruth_withoutMyOwnState() async {
        let rig = makeSUT()
        rig.service.snapshotResult = .success([state("other", .asleep, since: at(19, 23)), state("me", .asleep, since: at(19, 23))])
        await rig.sut.receive(updated(.asleep, since: at(19, 23), woke: false))
        await rig.sut.catchUp()
        XCTAssertEqual(rig.store.states.keys.sorted(), ["other"])
    }

    func test_catchUp_failure_keepsTheCache() async {
        let rig = makeSUT()
        rig.service.snapshotResult = .failure(URLError(.notConnectedToInternet))
        await rig.sut.receive(updated(.asleep, since: at(19, 23), woke: false))
        await rig.sut.catchUp()
        XCTAssertNotNil(rig.store.state(for: "peer"))
    }

    // MARK: - L'émetteur

    func test_withoutConsent_nothingIsCollected_norSent() async {
        let rig = makeSUT(consented: false)
        await liveTheNight(rig)
        XCTAssertTrue(rig.service.reportCalls.isEmpty)
        XCTAssertEqual(rig.journal.stored, .empty)
    }

    func test_aNightOnTheCharger_reportsAsleepFromTheEvening_thenAwake_oneByOne_inferred() async {
        let rig = makeSUT()
        await liveTheNight(rig)
        XCTAssertEqual(rig.service.reportCalls, [
            SleepReport(state: .asleep, since: at(19, 23), source: .inferred),
            SleepReport(state: .awake, since: at(20, 7, 5), source: .inferred),
        ])
    }

    func test_theDeviceSignals_driveTheEmitter_throughTheLane() async {
        let rig = makeSUT()
        rig.wentInactive.send(())
        await rig.sut.settle()
        rig.session.now = at(20, 7, 5)
        rig.becameActive.send(())
        await rig.sut.settle()
        XCTAssertEqual(rig.service.reportCalls.map(\.state), [.asleep, .awake])
    }

    func test_whatWasReported_neverLeavesAgain() async {
        let rig = makeSUT()
        await liveTheNight(rig)
        rig.session.now = at(20, 7, 30)
        await rig.sut.chargeChanged()
        await rig.sut.deviceBecameActive()
        XCTAssertEqual(rig.service.reportCalls.count, 2)
    }

    func test_aFailedReport_isRetriedAtTheNextObservation() async {
        let rig = makeSUT()
        rig.service.reportResults = [.failed]
        await liveTheNight(rig)
        XCTAssertEqual(rig.service.reportCalls.count, 1)
        rig.session.now = at(20, 7, 10)
        await rig.sut.chargeChanged()
        XCTAssertEqual(rig.service.reportCalls.map(\.state), [.asleep, .asleep, .awake])
    }

    func test_aConsentRefusedByTheServer_stopsEverything_andErasesTheJournal() async {
        let rig = makeSUT()
        rig.service.reportResults = [.consentRequired]
        await liveTheNight(rig)
        XCTAssertEqual(rig.service.reportCalls.count, 1)
        XCTAssertFalse(rig.consent.isConsented)
        XCTAssertEqual(rig.journal.stored, .empty)
    }

    func test_withdrawingTheConsent_erasesTheJournal_atRestToo() async {
        let rig = makeSUT()
        rig.session.now = at(19, 23)
        await rig.sut.deviceWentInactive()
        XCTAssertNotEqual(rig.journal.stored, .empty)
        rig.consent.set(MockSleepService.consented.withdrawn)
        XCTAssertEqual(rig.journal.stored, .empty)
        XCTAssertEqual(rig.sut.reporter.journal, .empty)
    }

    func test_reportManual_withoutConsent_sendsNothing() async {
        let rig = makeSUT(consented: false)
        let outcome = await rig.sut.reportManual(.asleep)
        XCTAssertEqual(outcome, .consentRequired)
        XCTAssertTrue(rig.service.reportCalls.isEmpty)
    }

    func test_reportManual_leavesNow_asManual_andHoldsBackOlderInferences() async {
        let rig = makeSUT()
        rig.session.now = at(19, 23)
        await rig.sut.deviceWentInactive()
        rig.session.now = at(20, 6, 50)
        let outcome = await rig.sut.reportManual(.awake)
        XCTAssertEqual(outcome, .recorded)
        rig.session.now = at(20, 7, 5)
        await rig.sut.deviceBecameActive()
        XCTAssertEqual(rig.service.reportCalls, [SleepReport(state: .awake, since: at(20, 6, 50), source: .manual)])
    }

    func test_reportManual_refusedForConsent_withdrawsLocally() async {
        let rig = makeSUT()
        rig.service.reportResults = [.consentRequired]
        let outcome = await rig.sut.reportManual(.asleep)
        XCTAssertEqual(outcome, .consentRequired)
        XCTAssertFalse(rig.consent.isConsented)
    }

    func test_aSimulatorWithoutChargeState_learnsNothingAboutTheCharge() async {
        let rig = makeSUT()
        rig.session.isCharging = nil
        await liveTheNight(rig)
        XCTAssertTrue(rig.service.reportCalls.isEmpty)
        XCTAssertFalse(rig.journal.stored.signals.contains { $0.kind == .charging || $0.kind == .unplugged })
    }

    // MARK: - Le compte

    func test_signingIn_readsTheConsent_beforeCollecting() async {
        let rig = makeSUT(viewer: nil, consented: false)
        rig.service.consentSettingsResult = .success(MockSleepService.consented)
        rig.session.viewer = "me"
        rig.sut.accountChanged(to: "me")
        await rig.sut.settle()
        XCTAssertEqual(rig.service.consentSettingsCallCount, 1)
        XCTAssertTrue(rig.consent.isConsented)
        XCTAssertTrue(rig.journal.stored.signals.contains { $0.kind == .active })
    }

    func test_signingIn_withoutConsent_collectsNothing() async {
        let rig = makeSUT(viewer: nil, consented: false)
        rig.session.viewer = "me"
        rig.sut.accountChanged(to: "me")
        await rig.sut.settle()
        XCTAssertFalse(rig.consent.isConsented)
        XCTAssertEqual(rig.journal.stored, .empty)
    }

    func test_logout_forgetsTheOthers_theConsent_andTheJournal() async {
        let rig = makeSUT()
        rig.sut.accountChanged(to: "me")
        await rig.sut.settle()
        await rig.sut.receive(updated(.asleep, since: at(19, 23), woke: false))
        rig.session.viewer = nil
        rig.sut.accountChanged(to: nil)
        XCTAssertTrue(rig.store.states.isEmpty)
        XCTAssertTrue(rig.feed.toasts.isEmpty)
        XCTAssertNil(rig.consent.settings)
        XCTAssertEqual(rig.journal.stored, .empty)
    }

    func test_aReconnectedSocket_catchesUp_rereadsTheConsent_andReports() async {
        let rig = makeSUT()
        rig.service.consentSettingsResult = .success(MockSleepService.consented)
        rig.session.now = at(19, 23)
        await rig.sut.deviceWentInactive()
        rig.session.now = at(20, 6)
        rig.connected.send(true)
        await rig.sut.settle()
        XCTAssertEqual(rig.service.consentSettingsCallCount, 1)
        XCTAssertEqual(rig.service.reportCalls, [SleepReport(state: .asleep, since: at(19, 23), source: .inferred)])
    }

    /// L'ouverture de la session et la première socket tombent ensemble : l'accord ne se lit qu'une fois (#26646).
    func test_signInThenTheFirstSocket_readTheConsentOnce_andALaterSocketReadsItAgain() async {
        let rig = makeSUT(viewer: nil, consented: false)
        rig.service.consentSettingsResult = .success(MockSleepService.consented)
        rig.session.viewer = "me"
        rig.sut.accountChanged(to: "me")
        rig.connected.send(true)
        await rig.sut.settle()
        XCTAssertEqual(rig.service.consentSettingsCallCount, 1)

        rig.connected.send(false)
        rig.session.now = rig.session.now.addingTimeInterval(OwnConsentFreshness.window)
        rig.connected.send(true)
        await rig.sut.settle()
        XCTAssertEqual(rig.service.consentSettingsCallCount, 2)
    }

    func test_firstAccountOfTheLaunch_keepsTheCache_onlyWhenItIsTheCacheOwner() async {
        let owner = makeSUT(viewer: nil, cacheOwner: "me")
        await owner.sut.receive(updated(.asleep, since: at(19, 23), woke: false))
        owner.session.viewer = "me"
        owner.sut.accountChanged(to: "me")
        XCTAssertNotNil(owner.store.state(for: "peer"))

        let stranger = makeSUT(viewer: nil, cacheOwner: "previous-account")
        await stranger.sut.receive(updated(.asleep, since: at(19, 23), woke: false))
        stranger.session.viewer = "me"
        stranger.sut.accountChanged(to: "me")
        XCTAssertTrue(stranger.store.states.isEmpty)
    }
}
