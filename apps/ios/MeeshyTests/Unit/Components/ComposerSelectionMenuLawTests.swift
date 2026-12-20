import XCTest
@testable import Meeshy

final class ComposerSelectionMenuLawTests: XCTestCase {

    func test_applying_bold_wrapsTheSelectionAndKeepsItSelected() throws {
        let result = try XCTUnwrap(ComposerSelectionMenuLaw.applying(.bold, to: "bonjour monde", selection: NSRange(location: 0, length: 7)))
        XCTAssertEqual(result.text, "**bonjour** monde")
        XCTAssertEqual(result.selection, NSRange(location: 2, length: 7))
    }

    func test_applying_twice_removesTheEmphase() throws {
        let first = try XCTUnwrap(ComposerSelectionMenuLaw.applying(.italic, to: "salut", selection: NSRange(location: 0, length: 5)))
        let second = try XCTUnwrap(ComposerSelectionMenuLaw.applying(.italic, to: first.text, selection: first.selection))
        XCTAssertEqual(second.text, "salut")
    }

    func test_applying_afterAnEmoji_countsUTF16PositionsAsCharacters() throws {
        let result = try XCTUnwrap(ComposerSelectionMenuLaw.applying(.underline, to: "😀 ok", selection: NSRange(location: 3, length: 2)))
        XCTAssertEqual(result.text, "😀 __ok__")
        XCTAssertEqual(result.selection, NSRange(location: 5, length: 2))
    }

    func test_applying_withoutSelection_changesNothing() {
        XCTAssertNil(ComposerSelectionMenuLaw.applying(.bold, to: "salut", selection: NSRange(location: 2, length: 0)))
    }

    func test_applying_withARangeOutsideTheText_changesNothing() {
        XCTAssertNil(ComposerSelectionMenuLaw.applying(.bold, to: "salut", selection: NSRange(location: 3, length: 9)))
    }

    func test_styles_offersBoldItalicUnderlineStrikethroughInThatOrder() {
        XCTAssertEqual(ComposerSelectionMenuLaw.styles, [.bold, .italic, .underline, .strikethrough])
    }

    func test_formatInsertionIndex_followsCutCopyPaste() {
        let groups: [String?] = [nil, "com.apple.menu.standard-edit", "com.apple.menu.lookup", "com.apple.menu.share"]
        XCTAssertEqual(ComposerSelectionMenuLaw.formatInsertionIndex(groupIdentifiers: groups, after: "com.apple.menu.standard-edit"), 2)
    }

    func test_formatInsertionIndex_withoutCutCopyPaste_goesLast() {
        let groups: [String?] = ["com.apple.menu.lookup", nil]
        XCTAssertEqual(ComposerSelectionMenuLaw.formatInsertionIndex(groupIdentifiers: groups, after: "com.apple.menu.standard-edit"), 2)
    }
}
