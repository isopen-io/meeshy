import XCTest
import CoreGraphics
import MeeshyUI
@testable import Meeshy

@MainActor
final class PostDetailReachAndVisibilityTests: XCTestCase {

    // MARK: - Un seul ordre de portée (#21859, feed-10)

    func test_metricOrder_isImpressionsThenViews_likeTheFeedAndTheReels() {
        XCTAssertEqual(PostReachMetric.displayOrder, [.impressions, .views])
    }

    func test_metric_iconsDifferBetweenImpressionsAndViews() {
        XCTAssertEqual(PostReachMetric.impressions.icon, "chart.bar.fill")
        XCTAssertEqual(PostReachMetric.views.icon, "eye.fill")
    }

    // MARK: - Le détail compte comme le fil (#21859, feed-10)

    func test_displayedCount_addsMyParticipation_whenTheServerDidNotCountItYet() {
        XCTAssertEqual(PostEngagementCount.displayed(served: 4, servedParticipation: false, localParticipation: true), 5)
    }

    func test_displayedCount_removesMyParticipation_whenIUndoIt() {
        XCTAssertEqual(PostEngagementCount.displayed(served: 4, servedParticipation: true, localParticipation: false), 3)
    }

    func test_displayedCount_isTheServedCount_whenNothingChanged() {
        XCTAssertEqual(PostEngagementCount.displayed(served: 4, servedParticipation: true, localParticipation: true), 4)
    }

    func test_displayedCount_neverGoesBelowZero() {
        XCTAssertEqual(PostEngagementCount.displayed(served: 0, servedParticipation: true, localParticipation: false), 0)
    }

    // MARK: StoryCanvasVisibility.isVisible — named-space frame, 0 = top of viewport
    func test_isVisible_fullyAbove_isFalse() {
        XCTAssertFalse(StoryCanvasVisibility.isVisible(canvasFrame: CGRect(x: 0, y: -300, width: 300, height: 200), viewportHeight: 800))
    }

    func test_isVisible_fullyBelow_isFalse() {
        XCTAssertFalse(StoryCanvasVisibility.isVisible(canvasFrame: CGRect(x: 0, y: 900, width: 300, height: 200), viewportHeight: 800))
    }

    func test_isVisible_partiallyOnScreen_isTrue() {
        XCTAssertTrue(StoryCanvasVisibility.isVisible(canvasFrame: CGRect(x: 0, y: -50, width: 300, height: 200), viewportHeight: 800))
        XCTAssertTrue(StoryCanvasVisibility.isVisible(canvasFrame: CGRect(x: 0, y: 400, width: 300, height: 200), viewportHeight: 800))
    }

    // MARK: StoryDetailPlaybackPolicy.isPaused — truth table (RF3)
    // Shared by the native story canvas AND the STORY-repost canvas so the off-screen
    // + call-aware pause policy can't drift between the two paths.
    func test_storyDetailPlaybackPolicy_playsWhenVisibleAndNoCall() {
        XCTAssertFalse(StoryDetailPlaybackPolicy.isPaused(visible: true, callActive: false))
    }

    func test_storyDetailPlaybackPolicy_pausesWhenOffScreen() {
        XCTAssertTrue(StoryDetailPlaybackPolicy.isPaused(visible: false, callActive: false))
    }

    func test_storyDetailPlaybackPolicy_pausesDuringCall_evenWhenVisible() {
        XCTAssertTrue(StoryDetailPlaybackPolicy.isPaused(visible: true, callActive: true))
    }

    func test_storyDetailPlaybackPolicy_pausesWhenOffScreenAndCall() {
        XCTAssertTrue(StoryDetailPlaybackPolicy.isPaused(visible: false, callActive: true))
    }
}
