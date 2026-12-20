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

    func test_accepts_anEditableFieldWithASwiftUIDelegate() {
        XCTAssertTrue(ComposerSelectionMenuLaw.accepts(isEditable: true, editsAttributes: false, delegateClassName: "SwiftUI.UITextViewAdapter"))
    }

    func test_accepts_refusesReadOnlyRichAndMeeshyOwnedFields() {
        XCTAssertFalse(ComposerSelectionMenuLaw.accepts(isEditable: false, editsAttributes: false, delegateClassName: nil))
        XCTAssertFalse(ComposerSelectionMenuLaw.accepts(isEditable: true, editsAttributes: true, delegateClassName: nil))
        XCTAssertFalse(ComposerSelectionMenuLaw.accepts(isEditable: true, editsAttributes: false, delegateClassName: "Meeshy.StoryInlineTextEditor"))
    }
}
