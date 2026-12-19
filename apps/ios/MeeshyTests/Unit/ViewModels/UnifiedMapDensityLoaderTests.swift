import XCTest
import MeeshySDK
@testable import Meeshy

/// Le service de densité, en double : il rend par cadre ce qu'on lui pose, peut retenir une réponse et peut échouer.
final class FakeUnifiedDensityService: NearbyDiscoveryServiceProviding, @unchecked Sendable {
    struct Down: Error {}

    var cellsByLatitude: [Double: [NearbyDensityCell]] = [:]
    var postsByLatitude: [Double: [NearbyPost]] = [:]
    var fails = false
    var nearbyFails = false
    var heldLatitudes: Set<Double> = []
    var heldNearbyLatitudes: Set<Double> = []
    private(set) var requestedLatitudes: [Double] = []
    private(set) var answeredLatitudes: [Double] = []
    private(set) var nearbyRequests: [(latitude: Double, radiusKm: Double)] = []
    private(set) var nearbyAnsweredLatitudes: [Double] = []

    func nearby(
        latitude: Double, longitude: Double, radiusKm: Double, cursor: Int, limit: Int
    ) async throws -> PaginatedAPIResponse<[NearbyPost]> {
        nearbyRequests.append((latitude, radiusKm))
        while heldNearbyLatitudes.contains(latitude) {
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
        nearbyAnsweredLatitudes.append(latitude)
        if nearbyFails { throw Down() }
        return PaginatedAPIResponse(success: true, data: postsByLatitude[latitude] ?? [], pagination: nil, error: nil)
    }

    func density(
        latitude: Double, longitude: Double, radiusKm: Double, cellSize: NearbyDensityCellSize
    ) async throws -> [NearbyDensityCell] {
        requestedLatitudes.append(latitude)
        while heldLatitudes.contains(latitude) {
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
        answeredLatitudes.append(latitude)
        if fails { throw Down() }
        return cellsByLatitude[latitude] ?? []
    }
}

enum UnifiedMapFixtures {
    static func frame(_ latitude: Double, radiusKm: Double = 25) -> UnifiedMapFrame {
        UnifiedMapFrame(center: UnifiedMapPoint(latitude: latitude, longitude: 2), radiusKm: radiusKm)
    }

    static func typed(_ latitude: Double, post: Int = 0, reel: Int = 0, story: Int = 0) -> NearbyDensityCell {
        NearbyDensityCell(cellLat: latitude, cellLng: 2, count: post + reel + story,
                          byType: NearbyDensityByType(post: post, reel: reel, story: story))
    }

    /// Une publication servie par `/posts/nearby` : son type, son badge de lieu, et le point que son auteur a consenti.
    static func served(_ id: String, type: String = "POST", consented: (latitude: Double, longitude: Double)? = (48.87, 2.36),
                       badge: (latitude: Double, longitude: Double) = (48.86, 2.29)) -> NearbyPost {
        let post: APIPost = JSONStub.decode("""
        {"id":"\(id)","type":"\(type)","content":"Ici","createdAt":"2026-08-24T10:00:00.000Z",
         "author":{"id":"a1","username":"alice"},
         "location":{"latitude":\(badge.latitude),"longitude":\(badge.longitude),"name":"Lieu"}}
        """)
        return NearbyPost(post: post, distanceMeters: 42,
                          geoPoint: consented.map { NearbyGeoPoint(latitude: $0.latitude, longitude: $0.longitude) })
    }

    @MainActor
    static func waitUntil(timeout: TimeInterval = 3, _ condition: @escaping @MainActor () -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if condition() { return true }
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
        return condition()
    }
}

/// Les cellules de densité d'un cadre (#21324) : un glisser ne part qu'une fois, sur le dernier cadre ; ce qui est déjà
/// connu se peint avant le réseau ; un échec garde ce qui est peint ; une réponse en retard n'écrase jamais le cadre
/// courant ; la densité se garde pour la session, par compte.
@MainActor
final class UnifiedMapDensityLoaderTests: XCTestCase {

    private func makeSUT(
        service: FakeUnifiedDensityService = FakeUnifiedDensityService(),
        store: UnifiedMapDensityStore = UnifiedMapDensityStore()
    ) -> (sut: UnifiedMapDensityLoader, service: FakeUnifiedDensityService, store: UnifiedMapDensityStore) {
        let sut = UnifiedMapDensityLoader(service: service, store: store, calm: .milliseconds(20))
        return (sut, service, store)
    }

    private func frame(_ latitude: Double, _ radiusKm: Double = 25) -> UnifiedMapFrame {
        UnifiedMapFixtures.frame(latitude, radiusKm: radiusKm)
    }

    private func typed(_ latitude: Double, _ post: Int, _ reel: Int, _ story: Int) -> NearbyDensityCell {
        UnifiedMapFixtures.typed(latitude, post: post, reel: reel, story: story)
    }

    private func grid(_ cells: [NearbyDensityCell], _ cellSize: NearbyDensityCellSize = .city) -> UnifiedMapDensityGrid {
        UnifiedMapDensityGrid(cells: cells.map(\.unified), cellSize: cellSize)
    }

    private func waitUntil(_ condition: @escaping @MainActor () -> Bool) async -> Bool {
        await UnifiedMapFixtures.waitUntil(condition)
    }

    // MARK: - La mémoire de session se vide au blocage et à la déconnexion (#21407)

    func test_holder_sameAccountSameBlocks_keepsItsMemory() {
        let first = UnifiedMapDensityStoreHolder.store(for: "me", blocked: ["x"])

        XCTAssertTrue(first === UnifiedMapDensityStoreHolder.store(for: "me", blocked: ["x"]))
    }

    func test_holder_aNewBlock_startsFromAnEmptyMemory() {
        let before = UnifiedMapDensityStoreHolder.store(for: "me", blocked: [])

        XCTAssertFalse(before === UnifiedMapDensityStoreHolder.store(for: "me", blocked: ["lina"]))
    }

    func test_holder_forget_startsFromAnEmptyMemory() {
        let before = UnifiedMapDensityStoreHolder.store(for: "me", blocked: [])

        UnifiedMapDensityStoreHolder.forget()

        XCTAssertFalse(before === UnifiedMapDensityStoreHolder.store(for: "me", blocked: []))
    }

    func test_logout_forgetsTheMapMemory() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Core/DependencyContainer.swift")
        let container = try String(contentsOf: url, encoding: .utf8)

        XCTAssertTrue(container.contains("UnifiedMapDensityStoreHolder.forget()"))
    }

    func test_frameChanged_burst_queriesOnceOnLastFrame() async {
        let (sut, service, _) = makeSUT()
        service.cellsByLatitude[30] = [typed(30, 5, 0, 0)]

        sut.frameChanged(frame(10), isOffline: false)
        sut.frameChanged(frame(20), isOffline: false)
        sut.frameChanged(frame(30), isOffline: false)

        let painted = await waitUntil { sut.state == .loaded }
        XCTAssertTrue(painted)
        XCTAssertEqual(service.requestedLatitudes, [30])
        XCTAssertEqual(sut.cells.map(\.latitude), [30])
        XCTAssertEqual(sut.cells.first?.counts?[.post], 5)
    }

    func test_frameChanged_knownFrame_servesSessionCacheBeforeNetwork() async {
        let (sut, service, _) = makeSUT()
        service.cellsByLatitude[10] = [typed(10, 4, 0, 0)]
        service.cellsByLatitude[20] = [typed(20, 0, 6, 0)]
        sut.frameChanged(frame(10), isOffline: false)
        _ = await waitUntil { sut.cells.map(\.latitude) == [10] && sut.state == .loaded }
        sut.frameChanged(frame(20), isOffline: false)
        _ = await waitUntil { sut.cells.map(\.latitude) == [20] && sut.state == .loaded }

        sut.frameChanged(frame(10), isOffline: false)

        XCTAssertEqual(sut.cells.map(\.latitude), [10], "le cadre connu se peint dans le même tour, avant le réseau")
        XCTAssertEqual(sut.state, .cachedStale)
        XCTAssertEqual(service.requestedLatitudes, [10, 20])
    }

    func test_frameChanged_serviceFails_keepsPreviousCellsAndSaysError() async {
        let (sut, service, _) = makeSUT()
        service.cellsByLatitude[10] = [typed(10, 4, 0, 0)]
        sut.frameChanged(frame(10), isOffline: false)
        _ = await waitUntil { sut.state == .loaded }
        service.fails = true

        sut.frameChanged(frame(20), isOffline: false)

        let failed = await waitUntil { sut.state == .error(UnifiedMapLayer.publications.rawValue) }
        XCTAssertTrue(failed)
        XCTAssertEqual(sut.cells.map(\.latitude), [10], "un échec n'efface pas ce qui est peint")
    }

    func test_frameChanged_slowOldFrame_neverOverwritesNewerCells() async {
        let (sut, service, _) = makeSUT()
        service.cellsByLatitude[10] = [typed(10, 4, 0, 0)]
        service.cellsByLatitude[20] = [typed(20, 0, 6, 0)]
        service.heldLatitudes = [10]
        sut.frameChanged(frame(10), isOffline: false)
        _ = await waitUntil { service.requestedLatitudes == [10] }

        sut.frameChanged(frame(20), isOffline: false)
        _ = await waitUntil { sut.cells.map(\.latitude) == [20] }
        service.heldLatitudes = []
        _ = await waitUntil { service.answeredLatitudes.count == 2 }
        await Task.yield()

        XCTAssertEqual(sut.cells.map(\.latitude), [20], "la réponse tardive de l'ancien cadre ne se publie pas")
        XCTAssertEqual(sut.state, .loaded)
    }

    func test_frameChanged_newMeshPending_keepsPaintedCellsUnderTheirOwnMesh() async {
        let (sut, service, _) = makeSUT()
        service.cellsByLatitude[10] = [typed(10, 4, 0, 0)]
        service.cellsByLatitude[20] = [typed(20, 0, 6, 0)]
        sut.frameChanged(frame(10, 25), isOffline: false)
        _ = await waitUntil { sut.state == .loaded }
        XCTAssertEqual(sut.cellSize, .city)
        service.heldLatitudes = [20]

        sut.frameChanged(frame(20, 3), isOffline: false)
        _ = await waitUntil { service.requestedLatitudes == [10, 20] }

        XCTAssertEqual(sut.cells.map(\.latitude), [10])
        XCTAssertEqual(sut.cellSize, .city, "les cellules encore peintes gardent la maille sous laquelle elles ont été servies")
        service.heldLatitudes = []
        let repainted = await waitUntil { sut.cells.map(\.latitude) == [20] }
        XCTAssertTrue(repainted)
        XCTAssertEqual(sut.cellSize, .neighborhood)
    }

    func test_frameChanged_offline_neverQueriesAndServesWhatIsKnown() async {
        let (sut, service, store) = makeSUT()
        store.keep(grid([typed(10, 4, 0, 0)]), for: frame(10).cacheKey)

        sut.frameChanged(frame(10), isOffline: true)
        try? await Task.sleep(nanoseconds: 80_000_000)

        XCTAssertEqual(sut.state, .offline)
        XCTAssertEqual(sut.cells.map(\.latitude), [10])
        XCTAssertTrue(service.requestedLatitudes.isEmpty, "hors ligne : rien ne part")
    }

    func test_reload_afterFailure_queriesCurrentFrameWithoutCalm() async {
        let (sut, service, _) = makeSUT()
        service.fails = true
        sut.frameChanged(frame(10), isOffline: false)
        _ = await waitUntil { sut.state == .error(UnifiedMapLayer.publications.rawValue) }
        service.fails = false
        service.cellsByLatitude[10] = [typed(10, 4, 0, 0)]

        await sut.reload(isOffline: false)

        XCTAssertEqual(sut.state, .loaded)
        XCTAssertEqual(sut.cells.map(\.latitude), [10])
    }

    // MARK: - La mémoire de session

    func test_init_storeHoldsLastDensity_paintsItBeforeAnyFrame() async {
        let service = FakeUnifiedDensityService()
        let store = UnifiedMapDensityStore()
        service.cellsByLatitude[10] = [typed(10, 4, 0, 0)]
        let first = UnifiedMapDensityLoader(service: service, store: store, calm: .milliseconds(20))
        first.frameChanged(frame(10), isOffline: false)
        _ = await waitUntil { first.state == .loaded }

        let reopened = UnifiedMapDensityLoader(service: service, store: store, calm: .milliseconds(20))

        XCTAssertEqual(reopened.cells.map(\.latitude), [10], "à la réouverture, la dernière densité se peint tout de suite")
        XCTAssertEqual(reopened.state, .cachedStale)
        XCTAssertEqual(reopened.cellSize, .city, "avec la maille sous laquelle elle a été servie")
        XCTAssertEqual(service.requestedLatitudes, [10])
    }

    func test_store_beyondCapacity_forgetsTheOldestFrame() {
        let store = UnifiedMapDensityStore()

        (0...UnifiedMapDensityStore.capacity).forEach { index in
            store.keep(grid([typed(Double(index), 3, 0, 0)]), for: "cadre-\(index)")
        }

        XCTAssertNil(store.grid(for: "cadre-0"))
        XCTAssertNotNil(store.grid(for: "cadre-1"))
        XCTAssertNotNil(store.grid(for: "cadre-\(UnifiedMapDensityStore.capacity)"))
    }

    func test_holder_anotherAccount_startsFromAnEmptyStore() {
        let alice = UnifiedMapDensityStoreHolder.store(for: "alice")
        alice.keep(grid([typed(10, 4, 0, 0)]), for: "cadre")

        let bob = UnifiedMapDensityStoreHolder.store(for: "bob")

        XCTAssertNil(bob.grid(for: "cadre"), "la densité servie à un compte ne se montre jamais à un autre")
        XCTAssertNil(bob.latest)
    }

    func test_holder_sameAccount_keepsTheStoreAcrossOpenings() {
        let first = UnifiedMapDensityStoreHolder.store(for: "carol")
        first.keep(grid([typed(10, 4, 0, 0)]), for: "cadre")

        let second = UnifiedMapDensityStoreHolder.store(for: "carol")

        XCTAssertEqual(second.grid(for: "cadre")?.cells.map(\.latitude), [10])
    }

    func test_holder_forget_emptiesTheCurrentStore() {
        let store = UnifiedMapDensityStoreHolder.store(for: "dave")
        store.keep(grid([typed(10, 4, 0, 0)]), for: "cadre")

        UnifiedMapDensityStoreHolder.forget()

        XCTAssertNil(UnifiedMapDensityStoreHolder.store(for: "dave").grid(for: "cadre"))
    }

    // MARK: - Le cadre

    func test_frame_cellSizeAndBounds_followTheRadius() throws {
        let near = frame(48.85, 3)
        let wide = frame(48.85, 200)

        XCTAssertEqual(near.cellSize, .neighborhood)
        XCTAssertEqual(wide.cellSize, .region)
        let bounds = try XCTUnwrap(near.bounds)
        XCTAssertTrue(bounds.contains(latitude: 48.85, longitude: 2))
        XCTAssertFalse(bounds.contains(latitude: 49.5, longitude: 2))
        XCTAssertEqual(near.cacheKey, frame(48.851, 3).cacheKey, "un micro-déplacement garde la même clé")
    }
}
