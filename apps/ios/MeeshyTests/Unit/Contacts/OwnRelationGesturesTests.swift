import Combine
import MeeshySDK
import XCTest
@testable import Meeshy

/// Ce que je fais d'une relation sur un autre de mes appareils s'applique ici sans rien relire (#19366).
@MainActor
final class OwnRelationGesturesTests: XCTestCase {

    private final class Effects {
        var forgotten: [String] = []
        var widgetRefreshes = 0
        nonisolated deinit {}
    }

    private struct Rig {
        let sut: OwnRelationGestures
        let directory: AvatarCircleDirectory
        let relations: MockRelationsService
        let effects: Effects
    }

    private let linksKey = CirclesViewModel.cacheKey
    private let blockedKey = BlockedViewModel.cacheKey
    private let friendsKey = FriendshipCache.PersistenceKeys.friendsList
    private let receivedKey = FriendshipCache.PersistenceKeys.receivedRequests

    override func setUp() async throws {
        try await super.setUp()
        await emptyStores()
    }

    override func tearDown() async throws {
        await emptyStores()
        try await super.tearDown()
    }

    private func emptyStores() async {
        let cache = CacheCoordinator.shared
        await cache.relationLinks.invalidate(for: linksKey)
        await cache.blockedUsers.invalidate(for: blockedKey)
        await cache.friends.invalidate(for: friendsKey)
        await cache.friendRequests.invalidate(for: receivedKey)
    }

    private func makeRig(_ links: [RelationLink], openSheet: ProfileCircleViewModel? = nil) async throws -> Rig {
        try await CacheCoordinator.shared.relationLinks.save(links, for: linksKey)
        let relations = MockRelationsService()
        relations.linksResult = .success(links)
        let directory = AvatarCircleDirectory(levelEvents: Empty().eraseToAnyPublisher(), relations: relations)
        directory.apply(links: links, viewerId: "me")
        let effects = Effects()
        let sut = OwnRelationGestures(
            gestures: Empty().eraseToAnyPublisher(),
            directory: directory,
            viewerId: { "me" },
            forgetFriend: { effects.forgotten.append($0) },
            refreshClosePeople: { effects.widgetRefreshes += 1 },
            openSheet: { $0 == openSheet?.userId ? openSheet : nil }
        )
        return Rig(sut: sut, directory: directory, relations: relations, effects: effects)
    }

    private func link(_ userId: String, _ level: RelationLevel) -> RelationLink {
        RelationLink(userId: userId, effectiveLevel: level, grantedByMe: level)
    }

    private func lowered(_ userId: String, to level: RelationLevel) -> OwnRelationGesture {
        .lowered(RelationLevelLoweredEvent(userId: userId, grantedByMe: level, effectiveLevel: level))
    }

    private func blocked(_ id: String) -> BlockedUser {
        BlockedUser(id: id, username: id, displayName: nil, avatar: nil, blockedAt: nil)
    }

    private func keptLinks() async -> [RelationLink]? {
        await CacheCoordinator.shared.relationLinks.loadIgnoringExpiry(for: linksKey)?.items
    }

    func test_lowered_rewritesTheBadgeAndTheKeptLink_withoutReading() async throws {
        let rig = try await makeRig([link("a", .blood), link("b", .friend)])

        await rig.sut.receive(lowered("a", to: .friend))

        let kept = await keptLinks()
        XCTAssertEqual(rig.directory.levels.level(for: "a"), .friend)
        XCTAssertEqual(kept?.map(\.effectiveLevel), [.friend, .friend])
        XCTAssertEqual(rig.relations.linksCallCount, 0)
        XCTAssertEqual(rig.effects.forgotten, [], "à Ami, l'amitié reste")
        XCTAssertEqual(rig.effects.widgetRefreshes, 1, "« Mes proches » perd cette personne")
    }

    /// La progression vers le cercle suivant ne voyage pas : la copie gardée se relit quand son écran s'ouvre.
    func test_lowered_theKeptLinksAreReadAgainWhenTheirScreenOpens() async throws {
        let rig = try await makeRig([link("a", .close)])

        await rig.sut.receive(lowered("a", to: .friend))

        guard case .stale = await CacheCoordinator.shared.relationLinks.load(for: linksKey) else {
            return XCTFail("la copie doit se peindre puis se relire")
        }
    }

    func test_loweredTwice_theEchoChangesNothing() async throws {
        let rig = try await makeRig([link("a", .close)])
        await rig.sut.receive(lowered("a", to: .friend))
        await rig.sut.receive(lowered("a", to: .friend))

        XCTAssertEqual(rig.effects.widgetRefreshes, 1)
        XCTAssertEqual(rig.relations.linksCallCount, 0)
    }

    func test_loweredUnderFriend_leavesTheKeptFriends_andTheOthersStay() async throws {
        let rig = try await makeRig([link("a", .friend), link("b", .friend)])
        let cache = CacheCoordinator.shared
        try await cache.friends.save([FriendRequestUser(id: "a", username: "a"), FriendRequestUser(id: "b", username: "b")], for: friendsKey)
        try await cache.friendRequests.save([
            FriendRequestFixture.make(id: "r1", senderId: "a", receiverId: "me", status: "accepted", senderUsername: "a"),
            FriendRequestFixture.make(id: "r2", senderId: "a", receiverId: "me", status: "pending", senderUsername: "a"),
            FriendRequestFixture.make(id: "r3", senderId: "b", receiverId: "me", status: "accepted", senderUsername: "b"),
        ], for: receivedKey)

        await rig.sut.receive(lowered("a", to: .public))

        let friends = await cache.friends.loadIgnoringExpiry(for: friendsKey)?.items
        let requests = await cache.friendRequests.loadIgnoringExpiry(for: receivedKey)?.items
        let links = await keptLinks()
        XCTAssertEqual(rig.effects.forgotten, ["a"])
        XCTAssertEqual(friends?.map(\.id), ["b"])
        XCTAssertEqual(requests?.map(\.id), ["r2", "r3"])
        XCTAssertEqual(links?.map(\.userId), ["b"])
        XCTAssertNil(rig.directory.levels.level(for: "a"))
    }

    func test_lowered_withNothingKept_writesNothing() async throws {
        let rig = try await makeRig([])
        await CacheCoordinator.shared.relationLinks.invalidate(for: linksKey)

        await rig.sut.receive(lowered("a", to: .friend))

        let kept = await keptLinks()
        XCTAssertNil(kept)
    }

    func test_blocked_dropsTheLink_andTheBlockedListIsReadAgainWhenItOpens() async throws {
        let rig = try await makeRig([link("a", .friend), link("b", .friend)])
        try await CacheCoordinator.shared.blockedUsers.save([blocked("z")], for: blockedKey)

        await rig.sut.receive(.blocked(userId: "a"))

        let links = await keptLinks()
        XCTAssertNil(rig.directory.levels.level(for: "a"))
        XCTAssertEqual(links?.map(\.userId), ["b"])
        XCTAssertEqual(rig.relations.linksCallCount, 0)
        guard case .stale(let kept, _) = await CacheCoordinator.shared.blockedUsers.load(for: blockedKey) else {
            return XCTFail("la personne bloquée n'est pas nommée : la liste se relit à son ouverture")
        }
        XCTAssertEqual(kept.map(\.id), ["z"])
    }

    func test_unblocked_leavesTheBlockedList_andReadsTheLinksOnlyWhenThePersonIsMissing() async throws {
        let rig = try await makeRig([link("a", .friend)])
        try await CacheCoordinator.shared.blockedUsers.save([blocked("a"), blocked("z")], for: blockedKey)

        await rig.sut.receive(.unblocked(userId: "a"))
        XCTAssertEqual(rig.relations.linksCallCount, 0, "le lien est déjà là")
        await rig.sut.receive(.unblocked(userId: "z"))

        let kept = await CacheCoordinator.shared.blockedUsers.loadIgnoringExpiry(for: blockedKey)?.items
        XCTAssertEqual(kept?.map(\.id), [])
        XCTAssertEqual(rig.relations.linksCallCount, 1)
    }

    /// Les écrans ouverts sont prévenus une fois les magasins à jour, dans l'ordre des gestes.
    func test_gesturesReachTheOpenScreens_inOrder() async throws {
        let gestures = PassthroughSubject<OwnRelationGesture, Never>()
        let sut = OwnRelationGestures(
            gestures: gestures.eraseToAnyPublisher(),
            directory: AvatarCircleDirectory(levelEvents: Empty().eraseToAnyPublisher(), relations: MockRelationsService()),
            viewerId: { "me" }, forgetFriend: { _ in }, refreshClosePeople: {}, openSheet: { _ in nil }
        )
        let sent: [OwnRelationGesture] = [.blocked(userId: "a"), lowered("b", to: .friend), .unblocked(userId: "a")]
        let delivered = expectation(description: "les trois gestes")
        delivered.expectedFulfillmentCount = sent.count
        var seen: [OwnRelationGesture] = []
        let listening = sut.applied.sink { seen.append($0); delivered.fulfill() }

        sent.forEach(gestures.send)
        await fulfillment(of: [delivered], timeout: 5)
        listening.cancel()

        XCTAssertEqual(seen, sent)
    }
}
