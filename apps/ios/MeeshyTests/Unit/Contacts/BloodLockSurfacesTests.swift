import XCTest
import MeeshySDK
@testable import Meeshy

/// Au palier Sang, tout est partagé d'office (#20359) : aucune demande ni offre de partage ne se montre quand le serveur
/// sert le verrou — absentes, jamais grisées. Sans verrou servi, le comportement d'avant tient.
@MainActor
final class BloodLockSurfacesTests: XCTestCase {

    private final class StubLocks: BloodLockProviding {
        var served: [String: RelationBloodLock] = [:]
        private(set) var refreshes = 0
        /// Joué UNE fois PENDANT une lecture, après que la réponse est fixée : le témoin y fait un geste local.
        var refreshHook: (@MainActor () async -> Void)?
        func lock(for userId: String) -> RelationBloodLock { served[userId.lowercased()] ?? .open }
        func refresh(_ userId: String) async -> RelationBloodLock {
            refreshes += 1
            let answer = lock(for: userId)
            let hook = refreshHook
            refreshHook = nil
            await hook?()
            return answer
        }
        func record(_ lock: RelationBloodLock, for userId: String) { served[userId.lowercased()] = lock }
    }

    private struct NeverRequests: SharedLocationRequesting {
        func requestSharedLocation(from userId: String, kind: SharedLocationRequestKind) async -> SharedLocationRequestOutcome { .sent }
    }

    private let full = RelationBloodLock(lockedByLevel: true, ritualSharesLocked: true)
    private let minor = RelationBloodLock(lockedByLevel: true, ritualSharesLocked: false)

    func test_canAsk_betweenLockedBloods_isFalse() {
        let locks = StubLocks()
        locks.served["bob"] = full
        let sut = SharedLocationAskCenter(requester: NeverRequests(), locks: locks)

        XCTAssertFalse(sut.canAsk("bob"))
        XCTAssertTrue(sut.positionIsSharedByDefault("bob"))
    }

    func test_canAsk_withoutServedLock_staysAsBefore() {
        let sut = SharedLocationAskCenter(requester: NeverRequests(), locks: StubLocks())

        XCTAssertTrue(sut.canAsk("bob"))
        XCTAssertFalse(sut.positionIsSharedByDefault("bob"))
    }

    func test_canAsk_forADeclaredMinor_staysAvailable() {
        let locks = StubLocks()
        locks.served["bob"] = minor
        let sut = SharedLocationAskCenter(requester: NeverRequests(), locks: locks)

        XCTAssertTrue(sut.canAsk("bob"))
    }

    private let bloodLink = RelationLink(userId: "a", effectiveLevel: .blood, grantedByMe: .blood)

    private func unloadedProfile(locks: BloodLockProviding, relations: MockRelationsService,
                                 friends: MockFriendService = MockFriendService()) -> ProfileCircleViewModel {
        relations.linksResult = .success([bloodLink])
        return ProfileCircleViewModel(userId: "a", relations: relations, friendService: friends,
                                      offlineQueue: MockOfflineQueue(), networkMonitor: FakeNetworkMonitor(isOnline: true),
                                      forgetFriendship: { _ in }, locks: locks)
    }

    private func profile(locks: BloodLockProviding) async -> ProfileCircleViewModel {
        let sut = unloadedProfile(locks: locks, relations: MockRelationsService())
        await sut.load()
        return sut
    }

    func test_offersSharedLocation_atALockedBlood_isFalse() async {
        await CacheCoordinator.shared.relationLinks.invalidate(for: CirclesViewModel.cacheKey)
        let locks = StubLocks()
        locks.served["a"] = full

        let sut = await profile(locks: locks)

        XCTAssertFalse(sut.offersSharedLocation)
    }

    func test_offersSharedLocation_atABloodWithoutServedLock_staysOffered() async {
        await CacheCoordinator.shared.relationLinks.invalidate(for: CirclesViewModel.cacheKey)

        let sut = await profile(locks: StubLocks())

        XCTAssertTrue(sut.offersSharedLocation)
    }

    func test_offersSharedLocation_forADeclaredMinor_staysOffered() async {
        await CacheCoordinator.shared.relationLinks.invalidate(for: CirclesViewModel.cacheKey)
        let locks = StubLocks()
        locks.served["a"] = minor

        let sut = await profile(locks: locks)

        XCTAssertTrue(sut.offersSharedLocation)
    }

    /// D'un Sang déjà connu, le verrou se demande avec les réglages de sa fiche (#26646), sans attendre le détail du lien :
    /// une requête pour tous. Il ne se relit pas ensuite.
    func test_load_aBloodKnownFromTheCache_readsItsLockAtTheOpening_onlyOnce() async throws {
        try await CacheCoordinator.shared.relationLinks.saveAsStale([bloodLink], for: CirclesViewModel.cacheKey)
        let locks = StubLocks()
        locks.served["a"] = full
        let relations = MockRelationsService()
        let readBeforeTheDetail = Locked(0)
        relations.linkHook = {
            let deadline = Date().addingTimeInterval(5)
            while await locks.refreshes == 0, Date() < deadline { await Task.yield() }
            let reads = await locks.refreshes
            readBeforeTheDetail.mutate { $0 = reads }
        }
        let sut = unloadedProfile(locks: locks, relations: relations)

        await sut.load()

        XCTAssertEqual(readBeforeTheDetail.read { $0 }, 1)
        XCTAssertEqual(locks.refreshes, 1)
        XCTAssertFalse(sut.offersSharedLocation)
        await CacheCoordinator.shared.relationLinks.invalidate(for: CirclesViewModel.cacheKey)
    }

    /// Au-delà d'un jour, le lien gardé se peint encore avant la liste relue : ses rangées demandent leurs réglages aussitôt,
    /// et le verrou part avec elles. L'attendre après la liste ferait deux requêtes de la même ouverture.
    func test_load_aBloodPaintedFromAnExpiredCache_readsItsLockWhileTheListIsStillRead() async throws {
        try await CacheCoordinator.shared.relationLinks.save([bloodLink], for: CirclesViewModel.cacheKey)
        await CacheCoordinator.shared.relationLinks.debugRewindFetchTimestamp(by: 25 * 3600, for: CirclesViewModel.cacheKey)
        let locks = StubLocks()
        locks.served["a"] = full
        let relations = MockRelationsService()
        let readBeforeTheList = Locked(0)
        relations.linksHook = {
            let deadline = Date().addingTimeInterval(5)
            while await locks.refreshes == 0, Date() < deadline { await Task.yield() }
            let reads = await locks.refreshes
            readBeforeTheList.mutate { $0 = reads }
        }
        let sut = unloadedProfile(locks: locks, relations: relations)

        await sut.load()

        XCTAssertEqual(readBeforeTheList.read { $0 }, 1)
        XCTAssertEqual(locks.refreshes, 1)
        XCTAssertFalse(sut.offersSharedLocation)
        await CacheCoordinator.shared.relationLinks.invalidate(for: CirclesViewModel.cacheKey)
    }

    /// Entre deux comptes de l'équipe, c'est le détail qui ouvre les outils du Sang (#16623), sans lien : ses rangées
    /// demandent alors leurs réglages, et le verrou part avec elles sans attendre les demandes en cours.
    func test_load_aBloodOpenedByTheServedVerdict_readsItsLockWithoutWaitingForTheRequests() async {
        await CacheCoordinator.shared.relationLinks.invalidate(for: CirclesViewModel.cacheKey)
        let locks = StubLocks()
        locks.served["a"] = full
        let friends = MockFriendService()
        let readBeforeTheRequests = Locked(0)
        friends.friendRequestsHook = {
            let deadline = Date().addingTimeInterval(5)
            while await locks.refreshes == 0, Date() < deadline { await Task.yield() }
            let reads = await locks.refreshes
            readBeforeTheRequests.mutate { $0 = reads }
        }
        let relations = MockRelationsService()
        let sut = unloadedProfile(locks: locks, relations: relations, friends: friends)
        relations.linksResult = .success([])
        relations.linkResult = .success(RelationLink(userId: "a", effectiveLevel: .public, grantedByMe: .public, accessLevel: .blood))

        await sut.load()

        XCTAssertEqual(readBeforeTheRequests.read { $0 }, 1)
        XCTAssertEqual(locks.refreshes, 1)
        XCTAssertFalse(sut.offersSharedLocation)
        await CacheCoordinator.shared.relationLinks.invalidate(for: CirclesViewModel.cacheKey)
    }

    /// Les autres surfaces lisent le centre : une réponse partie avant la baisse ne le laisse pas refermé sur un Proche.
    func test_load_aLockReadBeforeALowering_leavesTheCentreOpen() async throws {
        try await CacheCoordinator.shared.relationLinks.saveAsStale([bloodLink], for: CirclesViewModel.cacheKey)
        let service = MockBringService()
        service.settingsResult = .success(RelationPersonSettings(userId: "a", bringBlocked: false, bloodLock: full))
        let centre = BloodLockCenter(service: service)
        let sut = unloadedProfile(locks: centre, relations: MockRelationsService())
        service.onSettings = { _ = await sut.lower() }

        await sut.load()

        XCTAssertEqual(sut.shownLevel, .close)
        XCTAssertEqual(centre.lock(for: "a"), .open)
        await CacheCoordinator.shared.relationLinks.invalidate(for: CirclesViewModel.cacheKey)
    }

    /// Le verrou lu avant une baisse ne ferme pas la fiche du Proche qu'elle vient de poser.
    func test_load_aLockReadBeforeALowering_doesNotCloseTheLoweredProfile() async throws {
        try await CacheCoordinator.shared.relationLinks.saveAsStale([bloodLink], for: CirclesViewModel.cacheKey)
        let locks = StubLocks()
        locks.served["a"] = full
        let sut = unloadedProfile(locks: locks, relations: MockRelationsService())
        locks.refreshHook = { _ = await sut.lower() }

        await sut.load()

        XCTAssertEqual(sut.shownLevel, .close)
        XCTAssertTrue(sut.offersSharedLocation)
        await CacheCoordinator.shared.relationLinks.invalidate(for: CirclesViewModel.cacheKey)
    }

    /// Une baisse que le serveur refuse rend le Sang tel que le serveur l'a dit, verrou compris.
    func test_lower_refusedWhileTheLockIsRead_keepsTheServedLock() async throws {
        try await CacheCoordinator.shared.relationLinks.saveAsStale([bloodLink], for: CirclesViewModel.cacheKey)
        let locks = StubLocks()
        locks.served["a"] = full
        let relations = MockRelationsService()
        relations.lowerResult = .failure(URLError(.notConnectedToInternet))
        let sut = unloadedProfile(locks: locks, relations: relations)
        locks.refreshHook = { _ = await sut.lower() }

        await sut.load()

        XCTAssertEqual(sut.shownLevel, .blood)
        XCTAssertFalse(sut.offersSharedLocation)
        await CacheCoordinator.shared.relationLinks.invalidate(for: CirclesViewModel.cacheKey)
    }

    func test_reception_blockedByTheLock_rollsBackWithoutARawError() async {
        let service = MockBringService()
        service.settingsResult = .success(RelationPersonSettings(userId: "bob", bringBlocked: false))
        service.setBlockedResult = .failure(MeeshyError.rejected(
            APIRejection(statusCode: 409, code: "RELATION_BLOOD_LOCKED", message: "Entre Sangs, rien ne se coupe")))
        let locks = StubLocks()
        let sut = CircleReceptionBlockViewModel(userId: "bob", personSwitch: .reception(.bring), service: service, locks: locks)
        await sut.load()

        let saved = await sut.setOn(true)

        XCTAssertFalse(saved)
        XCTAssertFalse(sut.isOn)
        XCTAssertEqual(sut.notice, BloodLockWording.lockedNotice)
        XCTAssertTrue(locks.lock(for: "bob").isLocked)
    }

    func test_load_recordsTheServedLock() async {
        let service = MockBringService()
        service.settingsResult = .success(RelationPersonSettings(userId: "bob", bringBlocked: false, bloodLock: full))
        let locks = StubLocks()
        let sut = CircleReceptionBlockViewModel(userId: "bob", personSwitch: .reception(.bring), service: service, locks: locks)

        await sut.load()

        XCTAssertEqual(locks.lock(for: "bob"), full)
    }
}
