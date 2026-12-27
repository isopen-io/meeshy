import XCTest
@testable import Meeshy

/// A post comment row and a story comment row share their author tier, their
/// translation mark and their reactions (#13133, #24713, #24936, #26425): the like's
/// vocabulary — the ACTION as name, the COUNT as value — lives once, in
/// `CommentReactionBar`, and neither row redeclares it.
final class CommentRowPartsGuardTests: XCTestCase {

    private let rows = ["Views/CommentRowView.swift", "../Stories/Views/StoryCommentRowView.swift"]

    private func source(_ relative: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let text = try String(contentsOf: root.appendingPathComponent("Meeshy/Features/Main/\(relative)"), encoding: .utf8)
        return AppSourceGuard.stripComments(text)
    }

    func test_bothRows_mountTheSharedHeaderAndLike() throws {
        for row in rows {
            let text = try source(row)
            XCTAssertTrue(text.contains("CommentIdentityLine("), "\(row) must mount the shared author tier")
            XCTAssertTrue(text.contains("SocialTranslationMark("), "\(row) must mount the one translation mark, at the foot of its text")
            XCTAssertTrue(text.contains("CommentReactionBar("), "\(row) must mount the shared reactions")
            XCTAssertTrue(text.contains(".padding(.vertical, -CommentLine.trim(forHitSide: MeeshyControlSize.tapTarget))"),
                          "\(row) must keep its name line to the height of its text")
            XCTAssertTrue(text.contains(".padding(.vertical, -CommentReactionBar.rowTrim)"),
                          "\(row) must keep its action row thin without shrinking a touch target")
        }
    }

    func test_theLikeVocabulary_livesOnlyInTheSharedLike() throws {
        for row in rows {
            let text = try source(row)
            XCTAssertFalse(text.contains("a11y.comment.like.hint"), "\(row) redeclares the like's vocabulary")
            XCTAssertFalse(text.contains("EngagementGlyph("), "\(row) redraws the like's heart")
        }
        XCTAssertTrue(try source("Views/CommentRowParts.swift").contains("a11y.comment.like.hint"))
    }
}
