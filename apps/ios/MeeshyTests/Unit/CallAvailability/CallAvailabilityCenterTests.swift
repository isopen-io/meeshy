import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// « Dispo pour un appel » sur iOS (#18743), les deux rôles : le LECTEUR tient le statut servi, l'efface à
/// `call-availability:cleared` ou à la fin poussée et fait passer l'annonce dans la SyncPill ; la PERSONNE QUI SE POSE
/// voit son statut posé tout de suite, confirmé par l'accusé, rendu à l'échec — et rien ne survit à un changement de
/// compte.
@MainActor
final class CallAvailabilityCenterTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)
    private let paris = TimeZone(identifier: "Europe/Paris")!

    @MainActor
    private final class Session {
        var viewer: String?
        init(viewer: String?) { self.viewer = viewer }
    }

    private final class MemoryCacheOwner: CallAvailabilityCacheOwnerStoring {
        var owner: String?
        init(_ owner: String?) { self.owner = owner }
    }

    private struct Rig {
        let sut: CallAvailabilityCenter
        let store: CallAvailabilityStateStore
        let persistence: MemoryCallAvailabilityStatePersistence
        let feed: CallAvailabilityAnnouncementFeed
        let service: MockCallAvailabilityService
        let session: Session
        let connected: PassthroughSubject<Bool, Never>
    }

    private func makeSUT(viewer: String? = "me", names: [String: String] = ["peer": "Awa"],
                         cached: [CallAvailabilityState] = [], cacheOwner: String? = "me") -> Rig {
        let clock = self.clock
        let paris = self.paris
        let persistence = MemoryCallAvailabilityStatePersistence(cached)
        let store = CallAvailabilityStateStore(persistence: persistence, now: { clock })
        let feed = CallAvailabilityAnnouncementFeed(now: { clock })
        let service = MockCallAvailabilityService()
        service.acknowledgedWindow = CallAvailabilityWindow(since: clock, until: clock.addingTimeInterval(3_600))
        let session = Session(viewer: viewer)
        let connected = PassthroughSubject<Bool, Never>()
        let sut = CallAvailabilityCenter(
            store: store, feed: feed, service: service,
            viewerId: { session.viewer },
            displayName: { userId in names[userId] },
            now: { clock },
            timeZone: { paris },
            updatedEvents: Empty().eraseToAnyPublisher(),
            clearedEvents: Empty().eraseToAnyPublisher(),
            connected: connected.eraseToAnyPublisher(),
            cacheOwner: MemoryCacheOwner(cacheOwner)
        )
        return Rig(sut: sut, store: store, persistence: persistence, feed: feed, service: service, session: session, connected: connected)
    }

    private func state(_ userId: String = "peer") -> CallAvailabilityState {
        CallAvailabilityState(userId: userId, since: clock.addingTimeInterval(-60), until: clock.addingTimeInterval(3_000))
    }

    private func updated(_ userId: String = "peer", announced: Bool) -> CallAvailabilityUpdated {
        CallAvailabilityUpdated(userId: userId, state: state(userId), announcedAt: announced ? clock : nil)
    }

    // MARK: - Le lecteur

    func test_receiveUpdated_withAnnouncement_holdsTheState_andSaysItInTheSyncPill() async {
        let rig = makeSUT()

        await rig.sut.receive(updated(announced: true))

        XCTAssertEqual(rig.store.state(for: "peer"), state())
        XCTAssertEqual(rig.feed.current.map(\.userId), ["peer"])
        XCTAssertTrue(rig.feed.current.first?.label.contains("Awa") == true, "l'annonce nomme la personne")
    }

    func test_receiveUpdated_withoutAnnouncement_holdsTheState_silently() async {
        let rig = makeSUT()

        await rig.sut.receive(updated(announced: false))

        XCTAssertEqual(rig.store.state(for: "peer"), state())
        XCTAssertTrue(rig.feed.current.isEmpty, "une fin remplacée ou un rattrapage ne se réannonce pas")
    }

    func test_receiveUpdated_withUnknownName_neverShowsAnId() async {
        let rig = makeSUT(names: [:])

        await rig.sut.receive(updated(announced: true))

        XCTAssertEqual(rig.feed.current.count, 1)
        XCTAssertFalse(rig.feed.current[0].label.contains("peer"))
    }

    func test_receiveUpdated_aboutTheViewer_isIgnored() async {
        let rig = makeSUT()

        await rig.sut.receive(updated("me", announced: true))

        XCTAssertNil(rig.store.state(for: "me"))
        XCTAssertTrue(rig.feed.current.isEmpty, "mon propre statut n'est jamais rangé comme celui d'un autre")
    }

    func test_receiveCleared_removesTheState_andWithdrawsTheAnnouncement_withoutAnnouncingAnything() async {
        let rig = makeSUT()
        await rig.sut.receive(updated(announced: true))

        await rig.sut.receive(CallAvailabilityCleared(userId: "peer", reason: .ended))

        XCTAssertNil(rig.store.state(for: "peer"))
        XCTAssertTrue(rig.feed.current.isEmpty)
        XCTAssertTrue(rig.persistence.saved.isEmpty)
    }

    func test_receivePushedEnd_removesTheState_likeTheSocketEvent() async {
        let rig = makeSUT()
        await rig.sut.receive(updated(announced: false))

        rig.sut.receivePushedEnd(userId: "peer")

        XCTAssertNil(rig.store.state(for: "peer"))
    }

    func test_reconnection_catchesUp_withTheSnapshot_andMyOwnState_withoutMyselfAmongTheOthers() async {
        let rig = makeSUT(cached: [state("gone")])
        rig.service.snapshotResult = .success([state("peer"), state("me")])
        rig.service.mineResult = .success(CallAvailabilityWindow(since: clock, until: clock.addingTimeInterval(600)))

        rig.connected.send(true)
        await rig.sut.settle()

        XCTAssertNil(rig.store.state(for: "gone"))
        XCTAssertNotNil(rig.store.state(for: "peer"))
        XCTAssertNil(rig.store.state(for: "me"))
        XCTAssertEqual(rig.sut.openOwn?.until, clock.addingTimeInterval(600))
    }

    func test_catchUp_failure_keepsTheCache() async {
        let rig = makeSUT(cached: [state("peer")])
        rig.service.snapshotResult = .failure(URLError(.notConnectedToInternet))

        await rig.sut.catchUp()

        XCTAssertNotNil(rig.store.state(for: "peer"), "hors ligne, le cache reste servi")
    }

    // MARK: - La personne qui se pose

    func test_set_postsImmediately_thenTakesTheAcknowledgedWindow() async {
        let rig = makeSUT()

        let outcome = await rig.sut.set(.hour)

        guard case .set = outcome else { return XCTFail("\(outcome)") }
        XCTAssertEqual(rig.service.setCalls, [.hour])
        XCTAssertEqual(rig.service.setZones, ["Europe/Paris"])
        XCTAssertEqual(rig.sut.openOwn, rig.service.acknowledgedWindow)
    }

    func test_set_failure_rollsBack() async {
        let rig = makeSUT()
        rig.service.setResults = [.failed]

        let outcome = await rig.sut.set(.evening)

        XCTAssertEqual(outcome, .failed)
        XCTAssertNil(rig.sut.openOwn, "un statut qui n'est pas parti ne reste pas affiché")
    }

    func test_set_busy_isReplayedOnce() async {
        let rig = makeSUT()
        rig.service.setResults = [.busy]

        let outcome = await rig.sut.set(.hour)

        guard case .set = outcome else { return XCTFail("\(outcome)") }
        XCTAssertEqual(rig.service.setCalls, [.hour, .hour])
        XCTAssertNotNil(rig.sut.openOwn)
    }

    func test_end_removesImmediately_andRestoresOnFailure() async {
        let rig = makeSUT()
        _ = await rig.sut.set(.hour)
        rig.service.clearResults = [.failed]

        let outcome = await rig.sut.end()

        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(rig.sut.openOwn, rig.service.acknowledgedWindow)
    }

    func test_end_success_forgetsMyState() async {
        let rig = makeSUT()
        _ = await rig.sut.set(.hour)

        let outcome = await rig.sut.end()

        XCTAssertEqual(outcome, .cleared(true))
        XCTAssertNil(rig.sut.openOwn)
    }

    // MARK: - Le compte

    func test_accountChange_forgetsTheOthers_andMyState() async {
        let rig = makeSUT(cached: [state("peer")])
        rig.sut.accountChanged(to: "me")
        _ = await rig.sut.set(.hour)

        rig.sut.accountChanged(to: "other")

        XCTAssertTrue(rig.store.states.isEmpty)
        XCTAssertNil(rig.sut.openOwn)
    }

    func test_coldStart_ofTheCacheOwner_keepsTheCache() {
        let rig = makeSUT(cached: [state("peer")], cacheOwner: "me")

        rig.sut.accountChanged(to: "me")

        XCTAssertNotNil(rig.store.state(for: "peer"), "cache d'abord pour le compte qui l'a rangé")
    }

    func test_coldStart_ofAnotherAccount_dropsTheCache() {
        let rig = makeSUT(cached: [state("peer")], cacheOwner: "someone-else")

        rig.sut.accountChanged(to: "me")

        XCTAssertTrue(rig.store.states.isEmpty)
    }
}
