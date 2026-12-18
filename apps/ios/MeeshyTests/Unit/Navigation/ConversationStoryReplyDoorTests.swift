import XCTest
@testable import Meeshy
import MeeshySDK

/// #22630 — la citation d'une story dans une conversation ouvre CETTE story, à
/// SON index, par `StoryDoor` : chargée si le tray l'ignore, relue s'il la tient.
@MainActor
final class ConversationStoryReplyDoorTests: StoryViewModelTestCase {

    private func trayWithTwoAuthors() {
        sut.storyGroups = [
            makeStoryGroup(userId: "u-a", username: "a", stories: [makeStoryItem(id: "a1")]),
            makeStoryGroup(userId: "u-b", username: "b", stories: [makeStoryItem(id: "b1"), makeStoryItem(id: "b2")]),
        ]
    }

    func test_openStory_placesTheReaderOnTheGroupAndIndexOfTheCitedStory() {
        trayWithTwoAuthors()
        var overlay = ConversationOverlayState()

        overlay.openStory(.targetingStory(postId: "b2", inGroup: "u-b"), in: sut.storyGroups)

        XCTAssertTrue(overlay.showStoryViewer)
        XCTAssertEqual(overlay.storyViewerUserId, "u-b")
        XCTAssertEqual(overlay.storyViewerGroupIndex, 1)
        XCTAssertEqual(overlay.storyViewerSlideIndex, 1)
        XCTAssertEqual(overlay.storyViewerPostId, "b2")
        XCTAssertFalse(overlay.storyViewerStartAtFirstUnviewed)
    }

    func test_openStory_onAGroupTheTrayLost_opensNothing() {
        var overlay = ConversationOverlayState()

        overlay.openStory(.targetingStory(postId: "x", inGroup: "gone"), in: [])

        XCTAssertFalse(overlay.showStoryViewer)
    }

    func test_citationTap_throughTheDoor_opensTheCitedStoryAndRereadsIt() async {
        trayWithTwoAuthors()
        mockStoryService.fetchPostResult = .failure(URLError(.notConnectedToInternet))
        var overlay = ConversationOverlayState()
        var unavailable = false
        let relay = StoryViewerRelay { overlay.openStory($0, in: self.sut.storyGroups) }

        await StoryDoor(tray: sut, viewer: relay, stories: mockStoryService, likeIsPending: { _ in false })
            .open(postId: "b2") { unavailable = true }

        XCTAssertFalse(unavailable)
        XCTAssertEqual(overlay.storyViewerSlideIndex, 1)
        XCTAssertEqual(mockStoryService.lastFetchPostId, "b2", "la story tenue par le tray est relue")
    }

    func test_citationTap_isRoutedThroughTheStoryDoor() throws {
        let layer = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationView+MessageListLayer.swift"))
        let tap = try XCTUnwrap(layer.range(of: "onStoryReplyTap:"))
        let tail = String(layer[tap.upperBound...].prefix(500))
        XCTAssertTrue(tail.contains("StoryDoor(tray: storyViewModel"))
        XCTAssertTrue(tail.contains("openStory("))
        XCTAssertFalse(tail.contains("groupIndex(forStoryId:"))
    }
}
