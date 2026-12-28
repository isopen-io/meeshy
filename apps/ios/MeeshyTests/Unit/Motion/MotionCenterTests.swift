import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// Le mode de déplacement sur iOS (#18742), les deux rôles : le SANG tient l'état servi (remplacé, jamais fusionné ;
/// retiré par `cleared` ou par un mode inconnu), rattrapé à chaque socket accrochée ; l'ÉMETTEUR ne lit l'activité que si
/// le partage global est actif ET qu'au moins un Sang l'a reçu, et rapporte le mode confirmé sans doublon. Mon propre
/// état ne m'est jamais montré.
@MainActor
final class MotionCenterTests: XCTestCase {

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    @MainActor
    private final class Session {
        var viewer: String?
        var now: Date
        init(viewer: String?, now: Date) {
            self.viewer = viewer
            self.now = now
        }
    }

    @MainActor
    private final class MemoryCacheOwner: MotionCacheOwnerStoring {
        var owner: String?
        init(_ owner: String?) { self.owner = owner }
        nonisolated deinit {}
    }

    private struct Rig {
        let sut: MotionCenter
        let store: MotionStateStore
        let sharing: MotionSharingStore
        let service: MockMotionService
        let source: FakeDeviceMotionSource
        let session: Session
        let updated: PassthroughSubject<MotionUpdated, Never>
        let cleared: PassthroughSubject<MotionCleared, Never>
        let connected: PassthroughSubject<Bool, Never>
        let ticks: PassthroughSubject<Void, Never>
    }

    private func makeSUT(
        viewer: String? = "me",
        sharingEnabled: Bool? = true,
        openedPeers: Set<String> = ["peer"],
        cacheOwner: String? = "me"
    ) -> Rig {
        let session = Session(viewer: viewer, now: t0)
        let store = MotionStateStore(persistence: MemoryMotionStatePersistence(), now: { session.now })
        let sharing = MotionSharingStore(sharingEnabled: sharingEnabled, openedStorage: MemoryMotionOpenedPeers(openedPeers))
        let service = MockMotionService()
        let source = FakeDeviceMotionSource()
        let updated = PassthroughSubject<MotionUpdated, Never>()
        let cleared = PassthroughSubject<MotionCleared, Never>()
        let connected = PassthroughSubject<Bool, Never>()
        let ticks = PassthroughSubject<Void, Never>()
        let sut = MotionCenter(
            store: store, sharing: sharing, service: service, source: source,
            viewerId: { session.viewer },
            now: { session.now },
            updatedEvents: updated.eraseToAnyPublisher(),
            clearedEvents: cleared.eraseToAnyPublisher(),
            connected: connected.eraseToAnyPublisher(),
            becameActive: Empty().eraseToAnyPublisher(),
            ticks: ticks.eraseToAnyPublisher(),
            cacheOwner: MemoryCacheOwner(cacheOwner)
        )
        return Rig(sut: sut, store: store, sharing: sharing, service: service, source: source, session: session,
                   updated: updated, cleared: cleared, connected: connected, ticks: ticks)
    }

    private func state(_ userId: String = "peer", _ mode: MotionMode = .automotive) -> MotionState {
        MotionState(userId: userId, mode: mode, since: t0.addingTimeInterval(-600), expiresAt: t0.addingTimeInterval(1_200))
    }

    private func reading(_ mode: String, _ confidence: MotionReading.Confidence = .high, start: Date? = nil) -> MotionReading {
        MotionReading(stationary: mode == "stationary", walking: mode == "walking", running: false,
                      cycling: mode == "cycling", automotive: mode == "automotive",
                      confidence: confidence, startDate: start ?? t0)
    }

    // MARK: - Le Sang

    func test_receiveUpdated_holdsTheServedState_andCleared_removesIt() async {
        let rig = makeSUT()
        await rig.sut.receive(MotionUpdated(userId: "peer", state: state()))
        XCTAssertEqual(rig.store.state(for: "peer")?.mode, .automotive)
        await rig.sut.receive(MotionCleared(userId: "peer"))
        XCTAssertNil(rig.store.state(for: "peer"))
    }

    func test_receiveUpdated_anUnknownMode_removesTheHeldState() async {
        let rig = makeSUT()
        await rig.sut.receive(MotionUpdated(userId: "peer", state: state()))
        await rig.sut.receive(MotionUpdated(userId: "peer", state: nil))
        XCTAssertNil(rig.store.state(for: "peer"))
    }

    func test_receive_myOwnState_isNeverHeldAsSomeoneElses() async {
        let rig = makeSUT()
        await rig.sut.receive(MotionUpdated(userId: "me", state: state("me")))
        XCTAssertNil(rig.store.state(for: "me"))
    }

    func test_socketEvents_flowThroughTheOrderedLane() async {
        let rig = makeSUT()
        rig.updated.send(MotionUpdated(userId: "peer", state: state()))
        await rig.sut.settle()
        XCTAssertNotNil(rig.store.state(for: "peer"))
        rig.cleared.send(MotionCleared(userId: "peer"))
        await rig.sut.settle()
        XCTAssertNil(rig.store.state(for: "peer"))
    }

    func test_reconnect_catchesUpFromTheSnapshot_withoutMyOwnState() async {
        let rig = makeSUT()
        rig.service.snapshotResult = .success([state("peer", .cycling), state("me", .walking)])
        rig.connected.send(true)
        await rig.sut.settle()
        XCTAssertEqual(rig.store.state(for: "peer")?.mode, .cycling)
        XCTAssertNil(rig.store.state(for: "me"))
    }

    /// #26646 — la session et sa première socket : un seul accord lu ; la borne passée, il se relit.
    func test_signInThenTheFirstSocket_readTheConsentOnce_andALaterSocketReadsItAgain() async {
        let rig = makeSUT(viewer: nil)
        rig.session.viewer = "me"
        rig.sut.accountChanged(to: "me")
        rig.connected.send(true)
        await rig.sut.settle()
        XCTAssertEqual(rig.service.emitterSettingsCallCount, 1)

        rig.connected.send(false)
        rig.session.now = rig.session.now.addingTimeInterval(OwnConsentFreshness.window)
        rig.connected.send(true)
        await rig.sut.settle()
        XCTAssertEqual(rig.service.emitterSettingsCallCount, 2)
    }

    func test_accountChanged_toAnotherAccount_forgetsTheStatesAndThePeers() async {
        let rig = makeSUT()
        rig.sut.accountChanged(to: "me")
        await rig.sut.receive(MotionUpdated(userId: "peer", state: state()))
        rig.sut.accountChanged(to: "other")
        XCTAssertNil(rig.store.state(for: "peer"))
        XCTAssertTrue(rig.sharing.openedPeers.isEmpty)
        XCTAssertNil(rig.sharing.sharingEnabled)
    }

    // MARK: - L'émetteur

    func test_collection_startsOnlyWithTheGlobalSwitchOn_andAtLeastOnePeer() {
        XCTAssertTrue(makeSUT().source.isListening)
        XCTAssertFalse(makeSUT(openedPeers: []).source.isListening)
        XCTAssertFalse(makeSUT(sharingEnabled: false).source.isListening)
        XCTAssertFalse(makeSUT(sharingEnabled: nil).source.isListening)
    }

    func test_collection_theFirstPeerOpened_startsReading_andTheGlobalCut_stopsIt() {
        let rig = makeSUT(openedPeers: [])
        XCTAssertEqual(rig.source.beginCount, 0)
        rig.sharing.note(shared: true, with: "peer")
        XCTAssertTrue(rig.source.isListening)
        rig.sharing.setSharing(false)
        XCTAssertFalse(rig.source.isListening)
    }

    func test_aConfirmedReading_isReportedOnce_withItsStart() async {
        let rig = makeSUT()
        rig.source.emit(reading("walking", start: t0.addingTimeInterval(-120)))
        rig.source.emit(reading("walking", start: t0.addingTimeInterval(-120)))
        await rig.sut.settle()
        XCTAssertEqual(rig.service.reportCalls, [MotionReport(mode: .walking, since: t0.addingTimeInterval(-120))])
    }

    func test_aLowConfidenceReading_sendsNothing() async {
        let rig = makeSUT()
        rig.source.emit(reading("automotive", .low))
        await rig.sut.settle()
        XCTAssertTrue(rig.service.reportCalls.isEmpty)
    }

    func test_aChangedMode_isReportedAtOnce() async {
        let rig = makeSUT()
        rig.source.emit(reading("walking"))
        rig.session.now = t0.addingTimeInterval(60)
        rig.source.emit(reading("automotive", start: t0.addingTimeInterval(50)))
        await rig.sut.settle()
        XCTAssertEqual(rig.service.reportCalls.map(\.mode), [.walking, .automotive])
    }

    func test_aTick_remindsTheSameMode_onlyOnceItIsDue() async {
        let rig = makeSUT()
        rig.source.emit(reading("cycling"))
        await rig.sut.settle()
        rig.session.now = t0.addingTimeInterval(5 * 60)
        rig.ticks.send(())
        await rig.sut.settle()
        XCTAssertEqual(rig.service.reportCalls.count, 1)
        rig.session.now = t0.addingTimeInterval(20 * 60)
        rig.ticks.send(())
        await rig.sut.settle()
        XCTAssertEqual(rig.service.reportCalls.count, 2)
    }

    func test_aFailedReport_isRetriedAtTheNextTick() async {
        let rig = makeSUT()
        rig.service.reportResults = [.failed]
        rig.source.emit(reading("walking"))
        await rig.sut.settle()
        rig.ticks.send(())
        await rig.sut.settle()
        XCTAssertEqual(rig.service.reportCalls.count, 2)
    }

    func test_nothingIsReported_onceTheGlobalSwitchIsCut() async {
        let rig = makeSUT()
        rig.sharing.setSharing(false)
        rig.source.emit(reading("walking"))
        rig.ticks.send(())
        await rig.sut.settle()
        XCTAssertTrue(rig.service.reportCalls.isEmpty)
    }

    func test_cuttingThenReopening_forgetsWhatWasRead_andReportsTheModeAgain() async {
        let rig = makeSUT()
        rig.source.emit(reading("walking"))
        await rig.sut.settle()
        rig.sharing.setSharing(false)
        XCTAssertNil(rig.sut.reporter.latest)
        rig.sharing.setSharing(true)
        rig.source.emit(reading("walking"))
        await rig.sut.settle()
        XCTAssertEqual(rig.service.reportCalls.count, 2)
    }
}
