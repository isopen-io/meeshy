import XCTest
@testable import MeeshySDK
@testable import Meeshy

/// Le bandeau range les stories VUES derrière les non vues dès que le lecteur se referme (#24812).
///
/// `StoryTrayRules.sort` ne se rejouait qu'au chargement : un anneau qu'on venait de regarder gardait sa
/// place devant les stories encore fraîches jusqu'au rafraîchissement suivant. Pendant la lecture rien ne
/// bouge (le lecteur navigue dans l'ordre du bandeau) ; à la fermeture, l'ordre se règle.
@MainActor
final class StoryTrayReadingOrderTests: XCTestCase {

    private func group(_ id: String, viewed: Bool, minutesAgo: Double) -> StoryGroup {
        let story = StoryItem(id: "story-\(id)", content: id, media: [], storyEffects: nil,
                              createdAt: Date().addingTimeInterval(-minutesAgo * 60), expiresAt: nil, isViewed: viewed)
        return StoryGroup(id: id, username: id, avatarColor: "#6366F1", avatarURL: nil, stories: [story])
    }

    func test_settledOrder_whenAlreadySettled_isNil() {
        let groups = [group("fresh", viewed: false, minutesAgo: 5), group("seen", viewed: true, minutesAgo: 1)]
        XCTAssertNil(StoryTrayRules.settledOrder(groups, currentUserId: "me"))
    }

    func test_settledOrder_movesAJustViewedGroupBehindTheUnviewedOnes() throws {
        let groups = [group("seen", viewed: true, minutesAgo: 1),
                      group("fresh", viewed: false, minutesAgo: 30),
                      group("older", viewed: false, minutesAgo: 60)]
        let settled = try XCTUnwrap(StoryTrayRules.settledOrder(groups, currentUserId: "me"))
        XCTAssertEqual(settled.map(\.id), ["fresh", "older", "seen"])
    }

    func test_settledOrder_keepsMyOwnGroupFirstEvenWhenViewed() throws {
        let groups = [group("fresh", viewed: false, minutesAgo: 30), group("me", viewed: true, minutesAgo: 1)]
        let settled = try XCTUnwrap(StoryTrayRules.settledOrder(groups, currentUserId: "me"))
        XCTAssertEqual(settled.map(\.id), ["me", "fresh"])
    }

    func test_markViewed_doesNotReorderTheTrayWhileReading() {
        let vm = StoryViewModel(postService: MockPostService())
        vm.markViewedOutboxEnqueuer = { _, _ in }
        vm.storyGroups = [group("first", viewed: false, minutesAgo: 1), group("second", viewed: false, minutesAgo: 30)]
        vm.markViewed(storyId: "story-first")
        XCTAssertEqual(vm.storyGroups.map(\.id), ["first", "second"], "le lecteur navigue dans l'ordre du bandeau")
    }

    // MARK: - Les deux hôtes (Chats, Feed) passent par LE lecteur partagé

    private func source(_ relativePath: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(relativePath), encoding: .utf8)
    }

    func test_theSharedReaderSettlesTheTrayOrderWhenItCloses() throws {
        let code = try source("Meeshy/Features/Stories/Views/StoryViewerContainer.swift")
        XCTAssertTrue(code.contains("StoryTrayRules.settledOrder(storyViewModel.storyGroups"),
                      "StoryReaderCover règle l'ordre du bandeau à la fermeture du lecteur")
    }

    /// Le lecteur ouvert, la relecture du bandeau reste une différence : une lecture entière retirerait sous lui la
    /// story ouverte par un lien (#26655).
    func test_theSharedReaderTellsTheTrayItIsOpen() throws {
        let code = try source("Meeshy/Features/Stories/Views/StoryViewerContainer.swift")
        XCTAssertTrue(code.contains(".onAppear { [storyViewModel] in storyViewModel.trayReads.isReaderOpen = true }"))
        XCTAssertTrue(code.contains("storyViewModel.trayReads.isReaderOpen = false"))
    }
}
