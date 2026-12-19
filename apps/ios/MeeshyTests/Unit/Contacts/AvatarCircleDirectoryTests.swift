import XCTest
import Combine
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Les cercles servis, remis aux avatars (#20178) : ce que le serveur dit de chaque lien, jamais un niveau inventé, et
/// jamais une pastille sur moi-même.
@MainActor
final class AvatarCircleDirectoryTests: XCTestCase {

    private func link(_ userId: String, _ level: RelationLevel) -> RelationLink {
        RelationLink(userId: userId, effectiveLevel: level, grantedByMe: level)
    }

    func test_levels_mapEachServedLinkToItsEffectiveLevel() {
        let levels = AvatarCircleDirectory.levels(from: [link("a", .friend), link("b", .blood)], viewerId: "me")
        XCTAssertEqual(levels.level(for: "a"), .friend)
        XCTAssertEqual(levels.level(for: "b"), .blood)
        XCTAssertNil(levels.level(for: "c"))
    }

    func test_levels_neverMarkTheViewer() {
        let levels = AvatarCircleDirectory.levels(from: [link("me", .blood)], viewerId: "me")
        XCTAssertNil(levels.level(for: "me"))
    }

    func test_levels_publicLinkCarriesNoBadge() {
        let levels = AvatarCircleDirectory.levels(from: [link("a", .public)], viewerId: "me")
        XCTAssertNil(levels.level(for: "a"))
    }

    func test_raised_updatesOnlyThatPerson() {
        let sut = AvatarCircleDirectory(levelEvents: Empty().eraseToAnyPublisher())
        sut.apply(links: [link("a", .acquaintance), link("b", .friend)], viewerId: "me")
        sut.receive(RelationLevelRaisedEvent(userId: "a", level: .close, at: nil), viewerId: "me")
        XCTAssertEqual(sut.levels.level(for: "a"), .close)
        XCTAssertEqual(sut.levels.level(for: "b"), .friend)
    }

    /// #24850 — une élévation reçue en direct ne vivait qu'en mémoire : le cache des liens gardait l'ancien niveau, et
    /// la relance suivante repeignait la pastille d'avant tant que le serveur n'avait pas répondu.
    func test_revalidate_rewritesTheCachedLinksSoTheNextLaunchPaintsTheRaise() async throws {
        let store = await CacheCoordinator.shared.relationLinks
        try await store.save([link("a", .acquaintance)], for: CirclesViewModel.cacheKey)
        let relations = MockRelationsService()
        relations.linksResult = .success([link("a", .close)])
        let sut = AvatarCircleDirectory(levelEvents: Empty().eraseToAnyPublisher(), relations: relations)

        await sut.revalidate(viewerId: "me")

        let kept = await store.loadIgnoringExpiry(for: CirclesViewModel.cacheKey)
        await store.invalidate(for: CirclesViewModel.cacheKey)
        XCTAssertEqual(kept?.items.map(\.effectiveLevel), [.close])
        XCTAssertEqual(sut.levels.level(for: "a"), .close)
    }

    func test_revalidate_networkFails_keepsTheShownLevelsAndTheCache() async throws {
        let store = await CacheCoordinator.shared.relationLinks
        try await store.save([link("a", .friend)], for: CirclesViewModel.cacheKey)
        let relations = MockRelationsService()
        relations.linksResult = .failure(URLError(.notConnectedToInternet))
        let sut = AvatarCircleDirectory(levelEvents: Empty().eraseToAnyPublisher(), relations: relations)
        sut.apply(links: [link("a", .friend)], viewerId: "me")

        await sut.revalidate(viewerId: "me")

        let kept = await store.loadIgnoringExpiry(for: CirclesViewModel.cacheKey)
        await store.invalidate(for: CirclesViewModel.cacheKey)
        XCTAssertEqual(kept?.items.map(\.effectiveLevel), [.friend])
        XCTAssertEqual(sut.levels.level(for: "a"), .friend)
    }

    func test_raisedEvent_revalidatesTheServedLinks() async {
        let events = PassthroughSubject<RelationLevelRaisedEvent, Never>()
        let relations = MockRelationsService()
        relations.linksResult = .success([link("a", .close)])
        let sut = AvatarCircleDirectory(levelEvents: events.eraseToAnyPublisher(), relations: relations)

        let store = await CacheCoordinator.shared.relationLinks
        await store.invalidate(for: CirclesViewModel.cacheKey)

        events.send(RelationLevelRaisedEvent(userId: "a", level: .close, at: nil))
        var kept: [RelationLink] = []
        for _ in 0..<100 where kept.isEmpty {
            try? await Task.sleep(nanoseconds: 20_000_000)
            kept = await store.loadIgnoringExpiry(for: CirclesViewModel.cacheKey)?.items ?? []
        }

        await store.invalidate(for: CirclesViewModel.cacheKey)
        XCTAssertEqual(relations.linksCallCount, 1, "une élévation reçue relit les liens servis")
        XCTAssertEqual(kept.map(\.effectiveLevel), [.close], "les liens relus réécrivent le cache")
        XCTAssertEqual(sut.levels.level(for: "a"), .close)
    }

    func test_reset_forgetsEveryCircle() {
        let sut = AvatarCircleDirectory(levelEvents: Empty().eraseToAnyPublisher())
        sut.apply(links: [link("a", .friend)], viewerId: "me")
        sut.reset()
        XCTAssertEqual(sut.levels, .none)
    }
}
