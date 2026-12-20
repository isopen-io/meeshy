import XCTest
@testable import MeeshyUI

/// Nos conversations en commun (#24853) : deux colonnes, quatre lignes au plus, défilement dans le cadre au-delà de huit.
final class ProfileSharedConversationsGridTests: XCTestCase {

    func test_lines_countsPairsRoundedUp() {
        XCTAssertEqual([0, 1, 2, 7, 8, 9, 40].map { ProfileSharedConversationsGrid.lines(count: $0) }, [0, 1, 1, 4, 4, 5, 20])
    }

    func test_visibleLines_neverExceedsFour() {
        XCTAssertEqual([0, 1, 2, 7, 8, 9, 40].map { ProfileSharedConversationsGrid.visibleLines(count: $0) }, [0, 1, 1, 4, 4, 4, 4])
    }

    func test_scrolls_onlyBeyondEightConversations() {
        XCTAssertEqual([0, 1, 2, 7, 8, 9, 40].map { ProfileSharedConversationsGrid.scrolls(count: $0) },
                       [false, false, false, false, false, true, true])
    }

    func test_frameHeight_isNaturalUpToEight() {
        XCTAssertNil(ProfileSharedConversationsGrid.frameHeight(count: 8, cellHeight: 60, estimatedCellHeight: 56, spacing: 8))
    }

    func test_frameHeight_beyondEight_holdsExactlyFourLinesAndTheirGaps() {
        XCTAssertEqual(ProfileSharedConversationsGrid.frameHeight(count: 9, cellHeight: 60, estimatedCellHeight: 56, spacing: 8), 264)
        XCTAssertEqual(ProfileSharedConversationsGrid.frameHeight(count: 40, cellHeight: 60, estimatedCellHeight: 56, spacing: 8), 264)
    }

    func test_frameHeight_beforeTheCellIsMeasured_usesTheEstimate() {
        XCTAssertEqual(ProfileSharedConversationsGrid.frameHeight(count: 12, cellHeight: 0, estimatedCellHeight: 56, spacing: 8), 248)
    }

    func test_conversationsTab_laysTheSharedConversationsInTheGrid() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Profile/UserProfileSheet+ConversationsTab.swift")
        let source = try String(contentsOf: url, encoding: .utf8)

        XCTAssertTrue(source.contains("LazyVGrid("), "la liste en commun n'est plus une grille")
        XCTAssertTrue(source.contains("ProfileSharedConversationsGrid.frameHeight("), "le cadre ne lit plus la loi des quatre lignes")
        XCTAssertFalse(source.contains("ForEach(Array(effectiveConversations.enumerated())"), "la colonne sans fin est revenue")
    }
}
