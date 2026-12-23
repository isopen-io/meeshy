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

    // MARK: - #25145 — iOS 26 pose la question avec plusieurs plages

    func test_offersFormat_onASelectedWord() {
        XCTAssertTrue(ComposerSelectionMenuLaw.offersFormat(for: [NSRange(location: 0, length: 5)]))
    }

    func test_offersFormat_caretAlone_keepsTheSystemMenu() {
        XCTAssertFalse(ComposerSelectionMenuLaw.offersFormat(for: [NSRange(location: 3, length: 0)]))
    }

    func test_offersFormat_severalRanges_whenOneIsSelected() {
        XCTAssertTrue(ComposerSelectionMenuLaw.offersFormat(for: [NSRange(location: 0, length: 0), NSRange(location: 4, length: 3)]))
    }

    func test_offersFormat_noRange_keepsTheSystemMenu() {
        XCTAssertFalse(ComposerSelectionMenuLaw.offersFormat(for: []))
    }

    /// Le relais répond aux DEUX formes de la question : sous iOS 26, ne répondre qu'à la forme à plage unique
    /// laissait SwiftUI répondre seul à la forme à plages, et « Mise en forme » n'apparaissait pas.
    func test_relay_answersTheIOS26RangesQuestion_andReinterposesItself() throws {
        let relay = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerSelectionMenu.swift")
        XCTAssertTrue(relay.contains("editMenuForTextIn range: NSRange,"), "la forme à plage unique, iOS 16 à 18")
        XCTAssertTrue(relay.contains("editMenuForTextInRanges ranges: [NSValue],"), "la forme à plages d'iOS 26")
        XCTAssertTrue(relay.contains("return relay.interpose()"), "le relais se repose si SwiftUI a remis son délégué")
        XCTAssertFalse(relay.contains("private var installed = false"), "une installation unique perdait le relais en silence")
    }
}
