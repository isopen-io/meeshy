import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// L'heure locale d'un Ami sur iOS (#18739), les deux rôles : l'AMI tient le fuseau servi (remplacé, jamais fusionné ;
/// retiré par `cleared`) et fait passer l'annonce d'un changement dans la SyncPill sans jamais la ranger ; l'ÉMETTEUR ne
/// rapporte que le fuseau qui a changé depuis le dernier envoi réussi, connecté, à l'ouverture de session et à chaque
/// changement de fuseau. Mon propre fuseau ne m'est jamais montré.
@MainActor
final class LocalTimeCenterTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    @MainActor
    private final class Session {
        var viewer: String?
        var timeZone = "Europe/Paris"
        init(viewer: String?) { self.viewer = viewer }
    }

    private struct Rig {
        let sut: LocalTimeCenter
        let store: LocalTimeStateStore
        let feed: LocalTimeAnnouncementFeed
        let service: MockLocalTimeService
        let session: Session
        let timeZoneChanges: PassthroughSubject<Void, Never>
        let connected: PassthroughSubject<Bool, Never>
    }

    private final class MemoryCacheOwner: LocalTimeCacheOwnerStoring {
        var owner: String?
        init(_ owner: String?) { self.owner = owner }
    }

    private func makeSUT(viewer: String? = "me", names: [String: String] = ["peer": "Awa"], cacheOwner: String? = "me") -> Rig {
        let clock = self.clock
        let store = LocalTimeStateStore(persistence: MemoryLocalTimeStatePersistence())
        let feed = LocalTimeAnnouncementFeed(now: { clock })
        let service = MockLocalTimeService()
        let session = Session(viewer: viewer)
        let timeZoneChanges = PassthroughSubject<Void, Never>()
        let connected = PassthroughSubject<Bool, Never>()
        let sut = LocalTimeCenter(
            store: store, feed: feed, service: service,
            viewerId: { session.viewer },
            displayName: { names[$0] },
            currentTimeZone: { session.timeZone },
            updatedEvents: Empty().eraseToAnyPublisher(),
            clearedEvents: Empty().eraseToAnyPublisher(),
            timeZoneChanges: timeZoneChanges.eraseToAnyPublisher(),
            foreground: Empty().eraseToAnyPublisher(),
            connected: connected.eraseToAnyPublisher(),
            cacheOwner: MemoryCacheOwner(cacheOwner)
        )
        return Rig(sut: sut, store: store, feed: feed, service: service, session: session,
                   timeZoneChanges: timeZoneChanges, connected: connected)
    }

    private func updated(_ userId: String = "peer", _ timeZone: String = "Asia/Tokyo", announced: Bool) -> LocalTimeUpdated {
        LocalTimeUpdated(userId: userId, state: LocalTimeState(userId: userId, timeZone: timeZone),
                         announcement: announced ? LocalTimeAnnouncement(kind: .changed, at: clock) : nil)
    }

    // MARK: - L'Ami

    func test_receiveUpdated_withoutAnnouncement_holdsTheZone_andAnnouncesNothing() async {
        let rig = makeSUT()
        await rig.sut.receive(updated(announced: false))
        XCTAssertEqual(rig.store.timeZone(for: "peer"), "Asia/Tokyo")
        XCTAssertTrue(rig.feed.current.isEmpty)
    }

    func test_receiveUpdated_withAnnouncement_saysTheNewCity_inTheSyncPill() async {
        let rig = makeSUT()
        await rig.sut.receive(updated(announced: true))
        XCTAssertEqual(rig.feed.current.first?.label, LocalTimeWording.pillLabel(name: "Awa", timeZone: "Asia/Tokyo"))
        XCTAssertTrue(rig.feed.current.first?.label.contains("Tokyo") == true)
        XCTAssertEqual(rig.feed.entries.first?.id, "localTime.peer")
    }

    func test_receiveUpdated_unknownName_saysSomeoneClose() async {
        let rig = makeSUT(names: [:])
        await rig.sut.receive(updated(announced: true))
        XCTAssertEqual(rig.feed.current.first?.label, LocalTimeWording.pillLabel(name: nil, timeZone: "Asia/Tokyo"))
    }

    func test_aSilentUpdate_replacesTheHeldZone() async {
        let rig = makeSUT()
        await rig.sut.receive(updated(announced: true))
        await rig.sut.receive(updated("peer", "America/New_York", announced: false))
        XCTAssertEqual(rig.store.timeZone(for: "peer"), "America/New_York")
    }

    func test_receiveCleared_removesTheZone_andAnnouncesNothing() async {
        let rig = makeSUT()
        await rig.sut.receive(updated(announced: false))
        await rig.sut.receive(LocalTimeCleared(userId: "peer"))
        XCTAssertNil(rig.store.timeZone(for: "peer"))
        XCTAssertTrue(rig.feed.current.isEmpty)
    }

    func test_myOwnZone_isNeverShownToMe() async {
        let rig = makeSUT(viewer: "me")
        await rig.sut.receive(updated("me", announced: true))
        XCTAssertNil(rig.store.timeZone(for: "me"))
        XCTAssertTrue(rig.feed.current.isEmpty)
    }

    func test_onePillPerPerson_theLatestReplacesThePrevious() async {
        let rig = makeSUT()
        await rig.sut.receive(updated(announced: true))
        await rig.sut.receive(updated("peer", "America/New_York", announced: true))
        XCTAssertEqual(rig.feed.current.map(\.label), [LocalTimeWording.pillLabel(name: "Awa", timeZone: "America/New_York")])
    }

    func test_theSyncPillAnnouncement_goesOutAfterItsLifetime_neverPersists() {
        var now = clock
        let feed = LocalTimeAnnouncementFeed(now: { now })
        feed.post(userId: "peer", label: "Awa est désormais à l'heure de Tokyo")
        now = clock.addingTimeInterval(LocalTimeAnnouncementFeed.lifetime + 1)
        feed.expireDue()
        XCTAssertTrue(feed.current.isEmpty)
    }

    func test_catchUp_theSnapshotIsTheTruth_withoutMyOwnZone() async {
        let rig = makeSUT()
        rig.service.snapshotResult = .success([LocalTimeState(userId: "other", timeZone: "Africa/Dakar"),
                                               LocalTimeState(userId: "me", timeZone: "Europe/Paris")])
        await rig.sut.receive(updated(announced: false))
        await rig.sut.catchUp()
        XCTAssertEqual(rig.store.zones, ["other": "Africa/Dakar"])
    }

    func test_catchUp_failure_keepsTheCache() async {
        let rig = makeSUT()
        rig.service.snapshotResult = .failure(URLError(.notConnectedToInternet))
        await rig.sut.receive(updated(announced: false))
        await rig.sut.catchUp()
        XCTAssertEqual(rig.store.timeZone(for: "peer"), "Asia/Tokyo")
    }

    func test_aReconnectedSocket_catchesUp_andReports() async {
        let rig = makeSUT()
        rig.connected.send(true)
        await rig.sut.settle()
        XCTAssertEqual(rig.service.snapshotCallCount, 1)
        XCTAssertEqual(rig.service.reportCalls, ["Europe/Paris"])
    }

    // MARK: - L'émetteur

    func test_signingIn_reportsTheSystemZone() async {
        let rig = makeSUT(viewer: nil)
        rig.session.viewer = "me"
        rig.session.timeZone = "Asia/Tokyo"
        rig.sut.accountChanged(to: "me")
        await rig.sut.settle()
        XCTAssertEqual(rig.service.reportCalls, ["Asia/Tokyo"])
    }

    func test_aSystemZoneChange_reportsTheNewZone_onlyWhenItChanged() async {
        let rig = makeSUT()
        await rig.sut.reportCurrentTimeZone()
        rig.timeZoneChanges.send(())
        await rig.sut.settle()
        rig.session.timeZone = "America/New_York"
        rig.timeZoneChanges.send(())
        await rig.sut.settle()
        XCTAssertEqual(rig.service.reportCalls, ["Europe/Paris", "America/New_York"])
    }

    func test_aFailedReport_isRetriedAtTheNextObservation() async {
        let rig = makeSUT()
        rig.service.reportResult = .failed
        await rig.sut.reportCurrentTimeZone()
        rig.service.reportResult = nil
        await rig.sut.reportCurrentTimeZone()
        await rig.sut.reportCurrentTimeZone()
        XCTAssertEqual(rig.service.reportCalls, ["Europe/Paris", "Europe/Paris"])
    }

    func test_reportsNothing_whenSignedOut_orForAnUnreadableZone() async {
        let signedOut = makeSUT(viewer: nil)
        await signedOut.sut.reportCurrentTimeZone()
        XCTAssertTrue(signedOut.service.reportCalls.isEmpty)

        let unreadable = makeSUT()
        unreadable.session.timeZone = "Mars/Olympus"
        await unreadable.sut.reportCurrentTimeZone()
        XCTAssertTrue(unreadable.service.reportCalls.isEmpty)
    }

    // MARK: - Le compte

    func test_logout_forgetsEverything_andTheNextAccountReportsAfresh() async {
        let rig = makeSUT()
        rig.sut.accountChanged(to: "me")
        await rig.sut.settle()
        await rig.sut.receive(updated(announced: true))
        rig.session.viewer = nil
        rig.sut.accountChanged(to: nil)
        XCTAssertTrue(rig.store.zones.isEmpty)
        XCTAssertTrue(rig.feed.current.isEmpty)

        rig.session.viewer = "me"
        rig.sut.accountChanged(to: "me")
        await rig.sut.settle()
        XCTAssertEqual(rig.service.reportCalls, ["Europe/Paris", "Europe/Paris"])
    }

    func test_catchUp_inFlightDuringAnAccountSwitch_writesNothingForTheNewAccount() async {
        let rig = makeSUT(viewer: "me")
        rig.sut.accountChanged(to: "me")
        rig.service.snapshotResult = .success([LocalTimeState(userId: "amiDeA", timeZone: "Asia/Tokyo")])
        let sut = rig.sut
        let session = rig.session
        rig.service.snapshotHook = {
            session.viewer = "other-account"
            sut.accountChanged(to: "other-account")
        }
        await rig.sut.catchUp()
        XCTAssertTrue(rig.store.zones.isEmpty)
    }

    func test_firstAccountOfTheLaunch_keepsTheCache_onlyWhenItIsTheCacheOwner() async {
        let owner = makeSUT(viewer: nil, cacheOwner: "me")
        await owner.sut.receive(updated(announced: false))
        owner.session.viewer = "me"
        owner.sut.accountChanged(to: "me")
        XCTAssertEqual(owner.store.timeZone(for: "peer"), "Asia/Tokyo")

        let stranger = makeSUT(viewer: nil, cacheOwner: "previous-account")
        await stranger.sut.receive(updated(announced: false))
        stranger.session.viewer = "me"
        stranger.sut.accountChanged(to: "me")
        XCTAssertTrue(stranger.store.zones.isEmpty)
    }
}
