import XCTest
@testable import MeeshyUI

// MARK: - #25565 — l'attente de la carte est l'anneau du kit

final class StoryReaderLoadingRingTests: XCTestCase {

    func test_ringProgress_nothingMeasured_sweeps() {
        XCTAssertNil(StoryReaderLoadingOverlay.ringProgress(progress: 0, threshold: 0.95))
        XCTAssertNil(StoryReaderLoadingOverlay.ringProgress(progress: .nan, threshold: 0.95))
        XCTAssertNil(StoryReaderLoadingOverlay.ringProgress(progress: 0.5, threshold: 0))
    }

    func test_ringProgress_isTheShareOfTheWayToTheThreshold() throws {
        let half = try XCTUnwrap(StoryReaderLoadingOverlay.ringProgress(progress: 0.475, threshold: 0.95))
        XCTAssertEqual(half, 0.5, accuracy: 0.0001)
    }

    func test_ringProgress_isFullWhenTheOverlayLeaves() {
        XCTAssertEqual(StoryReaderLoadingOverlay.ringProgress(progress: 0.95, threshold: 0.95), 1)
        XCTAssertEqual(StoryReaderLoadingOverlay.ringProgress(progress: 1.2, threshold: 0.95), 1)
    }
}
