import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// La distance d'un Sang sur iOS (#18752), le rôle du lecteur : l'état servi est tenu (remplacé, jamais fusionné ;
/// retiré par `cleared` ou par un état illisible), rattrapé à chaque socket accrochée, oublié au changement de compte.
/// Ma propre distance ne m'est jamais montrée comme celle d'un autre.
@MainActor
final class BloodDistanceCenterTests: XCTestCase {

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    @MainActor
    private final class Session {
        var viewer: String?
        init(viewer: String?) { self.viewer = viewer }
    }

    @MainActor
    private final class MemoryCacheOwner: BloodDistanceCacheOwnerStoring {
        var owner: String?
        init(_ owner: String?) { self.owner = owner }
        nonisolated deinit {}
    }

    private struct Rig {
        let sut: BloodDistanceCenter
        let store: BloodDistanceStateStore
        let service: MockBloodDistanceService
        let session: Session
        let updated: PassthroughSubject<BloodDistanceUpdated, Never>
        let cleared: PassthroughSubject<BloodDistanceCleared, Never>
        let connected: PassthroughSubject<Bool, Never>
    }

    private func makeSUT(viewer: String? = "me", cacheOwner: String? = "me") -> Rig {
        let session = Session(viewer: viewer)
        let clock = t0
        let store = BloodDistanceStateStore(persistence: MemoryBloodDistancePersistence(), now: { clock })
        let service = MockBloodDistanceService()
        let updated = PassthroughSubject<BloodDistanceUpdated, Never>()
        let cleared = PassthroughSubject<BloodDistanceCleared, Never>()
        let connected = PassthroughSubject<Bool, Never>()
        let sut = BloodDistanceCenter(
            store: store, service: service,
            viewerId: { session.viewer },
            updatedEvents: updated.eraseToAnyPublisher(),
            clearedEvents: cleared.eraseToAnyPublisher(),
            connected: connected.eraseToAnyPublisher(),
            cacheOwner: MemoryCacheOwner(cacheOwner)
        )
        return Rig(sut: sut, store: store, service: service, session: session,
                   updated: updated, cleared: cleared, connected: connected)
    }

    private func state(_ userId: String = "peer", meters: Int = 3_200, bucket: BloodDistanceBucket = .km) -> BloodDistanceState {
        BloodDistanceState(userId: userId, distance: BloodDistanceValue(meters: meters, bucket: bucket),
                           measuredAt: t0.addingTimeInterval(-600), expiresAt: t0.addingTimeInterval(1_200))
    }

    func test_receiveUpdated_holdsTheServedState_andCleared_removesIt() async {
        let rig = makeSUT()
        await rig.sut.receive(BloodDistanceUpdated(userId: "peer", state: state()))
        XCTAssertEqual(rig.store.state(for: "peer")?.distance.meters, 3_200)
        await rig.sut.receive(BloodDistanceCleared(userId: "peer"))
        XCTAssertNil(rig.store.state(for: "peer"))
    }

    func test_receiveUpdated_replacesTheHeldState() async {
        let rig = makeSUT()
        await rig.sut.receive(BloodDistanceUpdated(userId: "peer", state: state(meters: 3_200)))
        await rig.sut.receive(BloodDistanceUpdated(userId: "peer", state: state(meters: 400, bucket: .meters)))
        XCTAssertEqual(rig.store.state(for: "peer")?.distance, BloodDistanceValue(meters: 400, bucket: .meters))
    }

    func test_receiveUpdated_anUnreadableState_removesTheHeldState() async {
        let rig = makeSUT()
        await rig.sut.receive(BloodDistanceUpdated(userId: "peer", state: state()))
        await rig.sut.receive(BloodDistanceUpdated(userId: "peer", state: nil))
        XCTAssertNil(rig.store.state(for: "peer"))
    }

    func test_receive_myOwnDistance_isNeverHeldAsSomeoneElses() async {
        let rig = makeSUT()
        await rig.sut.receive(BloodDistanceUpdated(userId: "me", state: state("me")))
        XCTAssertNil(rig.store.state(for: "me"))
    }

    func test_socketEvents_flowThroughTheOrderedLane() async {
        let rig = makeSUT()
        rig.updated.send(BloodDistanceUpdated(userId: "peer", state: state()))
        await rig.sut.settle()
        XCTAssertNotNil(rig.store.state(for: "peer"))
        rig.cleared.send(BloodDistanceCleared(userId: "peer"))
        await rig.sut.settle()
        XCTAssertNil(rig.store.state(for: "peer"))
    }

    func test_reconnect_catchesUpFromTheSnapshot_withoutMyOwnState() async {
        let rig = makeSUT()
        rig.service.snapshotResult = .success([state("peer", meters: 0, bucket: .near), state("me")])
        rig.connected.send(true)
        await rig.sut.settle()
        XCTAssertEqual(rig.store.state(for: "peer")?.distance.bucket, .near)
        XCTAssertNil(rig.store.state(for: "me"))
    }

    func test_reconnect_eachTimeTheSocketHooksBackOn_catchesUpAgain() async {
        let rig = makeSUT()
        rig.connected.send(true)
        await rig.sut.settle()
        rig.connected.send(false)
        rig.connected.send(true)
        await rig.sut.settle()
        XCTAssertEqual(rig.service.snapshotCallCount, 2)
    }

    func test_catchUp_aFailedSnapshot_keepsTheCache() async {
        let rig = makeSUT()
        await rig.sut.receive(BloodDistanceUpdated(userId: "peer", state: state()))
        rig.service.snapshotResult = .failure(URLError(.notConnectedToInternet))
        await rig.sut.catchUp()
        XCTAssertNotNil(rig.store.state(for: "peer"))
    }

    func test_catchUp_withoutASession_readsNothing() async {
        let rig = makeSUT(viewer: nil)
        await rig.sut.catchUp()
        XCTAssertEqual(rig.service.snapshotCallCount, 0)
    }

    func test_accountChanged_toAnotherAccount_forgetsTheDistances() async {
        let rig = makeSUT()
        rig.sut.accountChanged(to: "me")
        await rig.sut.receive(BloodDistanceUpdated(userId: "peer", state: state()))
        rig.sut.accountChanged(to: "other")
        XCTAssertNil(rig.store.state(for: "peer"))
    }

    func test_accountChanged_theCacheOwnerAtLaunch_keepsTheCache() async {
        let rig = makeSUT(cacheOwner: "me")
        await rig.sut.receive(BloodDistanceUpdated(userId: "peer", state: state()))
        rig.sut.accountChanged(to: "me")
        XCTAssertNotNil(rig.store.state(for: "peer"))
    }

    func test_accountChanged_anotherAccountAtLaunch_neverReadsThePreviousCache() async {
        let rig = makeSUT(cacheOwner: "someoneElse")
        await rig.sut.receive(BloodDistanceUpdated(userId: "peer", state: state()))
        rig.sut.accountChanged(to: "me")
        XCTAssertNil(rig.store.state(for: "peer"))
    }
}
