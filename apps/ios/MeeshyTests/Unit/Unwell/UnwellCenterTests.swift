import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// « Je ne me sens pas bien » sur iOS (#18749), les deux rôles : le SANG tient l'état servi, l'efface à `unwell:cleared`
/// ou à la levée poussée et fait passer l'annonce dans la SyncPill ; la PERSONNE QUI DÉCLARE voit son geste posé tout de
/// suite, confirmé par l'accusé, rendu à l'échec — et rien de tout cela ne survit à un changement de compte.
@MainActor
final class UnwellCenterTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    @MainActor
    private final class Session {
        var viewer: String?
        init(viewer: String?) { self.viewer = viewer }
    }

    private final class MemoryCacheOwner: UnwellCacheOwnerStoring {
        var owner: String?
        init(_ owner: String?) { self.owner = owner }
    }

    private struct Rig {
        let sut: UnwellCenter
        let store: UnwellStateStore
        let persistence: MemoryUnwellStatePersistence
        let feed: UnwellAnnouncementFeed
        let service: MockUnwellService
        let session: Session
        let connected: PassthroughSubject<Bool, Never>
    }

    private func makeSUT(viewer: String? = "me", names: [String: String] = ["peer": "Awa"], cached: [UnwellState] = [],
                         cacheOwner: String? = "me") -> Rig {
        let clock = self.clock
        let persistence = MemoryUnwellStatePersistence(cached)
        let store = UnwellStateStore(persistence: persistence, now: { clock })
        let feed = UnwellAnnouncementFeed(now: { clock })
        let service = MockUnwellService()
        service.acknowledgedSince = clock.addingTimeInterval(-30)
        let session = Session(viewer: viewer)
        let connected = PassthroughSubject<Bool, Never>()
        let sut = UnwellCenter(
            store: store, feed: feed, service: service,
            viewerId: { session.viewer },
            displayName: { userId in names[userId] },
            now: { clock },
            declaredEvents: Empty().eraseToAnyPublisher(),
            clearedEvents: Empty().eraseToAnyPublisher(),
            connected: connected.eraseToAnyPublisher(),
            cacheOwner: MemoryCacheOwner(cacheOwner)
        )
        return Rig(sut: sut, store: store, persistence: persistence, feed: feed, service: service, session: session, connected: connected)
    }

    private func state(_ userId: String = "peer") -> UnwellState {
        UnwellState(userId: userId, since: clock.addingTimeInterval(-600), expiresAt: clock.addingTimeInterval(UnwellContract.stateTtl - 600))
    }

    private func declared(_ userId: String = "peer", announced: Bool) -> UnwellDeclared {
        UnwellDeclared(userId: userId, state: state(userId), announcedAt: announced ? clock : nil)
    }

    // MARK: - Le Sang

    func test_receiveDeclared_withAnnouncement_holdsTheState_andSaysItInTheSyncPill() async {
        let rig = makeSUT()

        await rig.sut.receive(declared(announced: true))

        XCTAssertEqual(rig.store.state(for: "peer"), state())
        XCTAssertEqual(rig.feed.current.map(\.userId), ["peer"])
        XCTAssertTrue(rig.feed.current.first?.label.contains("Awa") == true, "l'annonce nomme la personne")
    }

    func test_receiveDeclared_withoutAnnouncement_holdsTheState_silently() async {
        let rig = makeSUT()

        await rig.sut.receive(declared(announced: false))

        XCTAssertEqual(rig.store.state(for: "peer"), state())
        XCTAssertTrue(rig.feed.current.isEmpty, "un rattrapage ou une reprise ne se réannonce pas")
    }

    func test_receiveDeclared_withUnknownName_announcesSomeoneClose_withoutAnyId() async {
        let rig = makeSUT(names: [:])

        await rig.sut.receive(declared(announced: true))

        XCTAssertEqual(rig.feed.current.count, 1)
        XCTAssertFalse(rig.feed.current[0].label.contains("peer"), "jamais un identifiant à la place d'un nom")
    }

    func test_receiveDeclared_aboutTheViewer_isIgnored() async {
        let rig = makeSUT()

        await rig.sut.receive(declared("me", announced: true))

        XCTAssertNil(rig.store.state(for: "me"))
        XCTAssertTrue(rig.feed.current.isEmpty, "mon propre état n'est jamais rangé comme celui d'un autre")
    }

    func test_receiveCleared_removesTheState_andWithdrawsTheAnnouncement() async {
        let rig = makeSUT()
        await rig.sut.receive(declared(announced: true))

        await rig.sut.receive(UnwellCleared(userId: "peer", reason: .better))

        XCTAssertNil(rig.store.state(for: "peer"))
        XCTAssertTrue(rig.feed.current.isEmpty)
        XCTAssertTrue(rig.persistence.saved.isEmpty, "la levée s'efface aussi au repos")
    }

    func test_receivePushedClearing_removesTheState_likeTheSocketEvent() async {
        let rig = makeSUT()
        await rig.sut.receive(declared(announced: true))

        rig.sut.receivePushedClearing(userId: "peer")

        XCTAssertNil(rig.store.state(for: "peer"))
        XCTAssertTrue(rig.feed.current.isEmpty)
    }

    func test_receivePushedClearing_aboutTheViewer_isIgnored() async {
        let rig = makeSUT()
        await rig.sut.receive(declared(announced: false))

        rig.sut.receivePushedClearing(userId: "me")

        XCTAssertEqual(rig.store.state(for: "peer"), state())
    }

    func test_catchUp_reconcilesWithTheSnapshot_withoutTheViewersOwnState() async {
        let rig = makeSUT(cached: [state("gone")])
        rig.service.snapshotResult = .success([state("peer"), state("me")])

        await rig.sut.catchUp()

        XCTAssertEqual(Set(rig.store.states.keys), ["peer"], "l'instantané fait foi, et mon état n'y est jamais rangé")
    }

    func test_catchUp_withoutViewer_asksNothing() async {
        let rig = makeSUT(viewer: nil)

        await rig.sut.catchUp()

        XCTAssertEqual(rig.service.snapshotCount, 0)
    }

    func test_catchUp_whenTheSnapshotFails_keepsTheCache() async {
        let rig = makeSUT(cached: [state("peer")])
        rig.service.snapshotResult = .failure(URLError(.notConnectedToInternet))

        await rig.sut.catchUp()

        XCTAssertEqual(rig.store.state(for: "peer"), state("peer"), "hors ligne, le cache reste servi")
    }

    func test_socketConnected_catchesUp_throughTheLane() async {
        let rig = makeSUT()
        rig.service.snapshotResult = .success([state("peer")])

        rig.connected.send(true)
        await rig.sut.settle()

        XCTAssertEqual(rig.service.snapshotCount, 1)
        XCTAssertEqual(rig.store.state(for: "peer"), state("peer"))
    }

    // MARK: - La personne qui déclare

    func test_declare_confirmed_holdsTheAcknowledgedSince() async {
        let rig = makeSUT()

        let outcome = await rig.sut.declare()

        guard case .declared = outcome else { return XCTFail("attendu : declared, reçu \(outcome)") }
        XCTAssertEqual(rig.sut.openDeclaration?.since, clock.addingTimeInterval(-30), "l'accusé fait foi")
        XCTAssertEqual(rig.service.declareCount, 1)
    }

    func test_declare_failed_rollsBack() async {
        let rig = makeSUT()
        rig.service.declareResults = [.failed]

        let outcome = await rig.sut.declare()

        XCTAssertEqual(outcome, .failed)
        XCTAssertNil(rig.sut.ownDeclaration, "un geste qui n'est pas parti ne se montre pas comme parti")
    }

    func test_declare_consentRequired_rollsBack() async {
        let rig = makeSUT()
        rig.service.declareResults = [.consentRequired]

        let outcome = await rig.sut.declare()

        XCTAssertEqual(outcome, .consentRequired)
        XCTAssertNil(rig.sut.ownDeclaration)
    }

    func test_declare_busy_withAnOpenDeclaration_keepsTheOpenOne() async {
        let rig = makeSUT()
        _ = await rig.sut.declare()
        let open = rig.sut.ownDeclaration
        rig.service.declareResults = [.busy]

        _ = await rig.sut.declare()

        XCTAssertEqual(rig.sut.ownDeclaration, open)
    }

    func test_feelBetter_cleared_removesTheDeclaration() async {
        let rig = makeSUT()
        _ = await rig.sut.declare()

        let outcome = await rig.sut.feelBetter()

        XCTAssertEqual(outcome, .cleared(true))
        XCTAssertNil(rig.sut.ownDeclaration)
        XCTAssertEqual(rig.service.clearCount, 1)
    }

    func test_feelBetter_failed_restoresTheDeclaration() async {
        let rig = makeSUT()
        _ = await rig.sut.declare()
        let open = rig.sut.ownDeclaration
        rig.service.clearResults = [.failed]

        let outcome = await rig.sut.feelBetter()

        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(rig.sut.ownDeclaration, open, "« Ça va mieux » qui n'est pas parti laisse le signal affiché")
    }

    func test_forgetOwnDeclaration_dropsIt_withoutCallingTheServer() async {
        let rig = makeSUT()
        _ = await rig.sut.declare()

        rig.sut.forgetOwnDeclaration()

        XCTAssertNil(rig.sut.ownDeclaration)
        XCTAssertEqual(rig.service.clearCount, 0)
    }

    // MARK: - Le compte

    func test_accountChanged_toAnotherAccount_forgetsEverything() async {
        let rig = makeSUT()
        rig.sut.accountChanged(to: "me")
        await rig.sut.receive(declared(announced: true))
        _ = await rig.sut.declare()

        rig.sut.accountChanged(to: "other")

        XCTAssertTrue(rig.store.states.isEmpty)
        XCTAssertTrue(rig.feed.current.isEmpty)
        XCTAssertNil(rig.sut.ownDeclaration, "ma déclaration ne survit à aucun changement de compte")
    }

    func test_accountChanged_atLaunch_byTheCacheOwner_keepsTheCache() {
        let rig = makeSUT(cached: [state("peer")], cacheOwner: "me")

        rig.sut.accountChanged(to: "me")

        XCTAssertEqual(rig.store.state(for: "peer"), state("peer"), "cache d'abord pour son propriétaire")
    }

    func test_accountChanged_atLaunch_byAnotherAccount_dropsTheCache() {
        let rig = makeSUT(cached: [state("peer")], cacheOwner: "someone-else")

        rig.sut.accountChanged(to: "me")

        XCTAssertNil(rig.store.state(for: "peer"), "un autre compte ne lit jamais l'état des Sangs du précédent")
    }

    func test_accountChanged_toLoggedOut_dropsTheCache() {
        let rig = makeSUT(cached: [state("peer")])
        rig.sut.accountChanged(to: "me")

        rig.sut.accountChanged(to: nil)

        XCTAssertTrue(rig.store.states.isEmpty)
    }
}
