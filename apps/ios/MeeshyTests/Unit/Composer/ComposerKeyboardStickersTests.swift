import XCTest
@testable import Meeshy

/// #23150 — un Genmoji ou un sticker du clavier n'entre pas dans le texte : il
/// en sort, dans l'ordre, et le texte qui l'entourait reste intact.
final class ComposerKeyboardStickersTests: XCTestCase {

    private let key = NSAttributedString.Key("test.glyph")

    private func text(_ parts: [(String, Data?)]) -> NSAttributedString {
        parts.reduce(into: NSMutableAttributedString()) { result, part in
            let attributes: [NSAttributedString.Key: Any] = part.1.map { [key: $0] } ?? [:]
            result.append(NSAttributedString(string: part.0, attributes: attributes))
        }
    }

    private func split(_ attributed: NSAttributedString) -> ComposerKeyboardStickers.Split<Data> {
        ComposerKeyboardStickers.split(attributed, key: key) { $0 as? Data }
    }

    func test_split_plainText_extractsNothing() {
        let result = split(text([("Bonjour", nil)]))
        XCTAssertTrue(result.stickers.isEmpty)
        XCTAssertEqual(result.remaining.string, "Bonjour")
    }

    func test_split_glyphsInsideText_leaveInOrder_andTheTextAroundStays() {
        let first = Data([1]), second = Data([2])
        let result = split(text([("Salut ", nil), ("\u{FFFC}", first), (" toi ", nil), ("\u{FFFC}", second)]))
        XCTAssertEqual(result.stickers, [first, second])
        XCTAssertEqual(result.remaining.string, "Salut  toi ")
    }

    func test_bar_letsTheFieldReceiveKeyboardStickers_onlyWhereStickersSend() throws {
        let field = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"))
        XCTAssertTrue(field.contains("acceptsKeyboardStickers: stickerDrawer != nil"))
        let reader = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerKeyboardStickers.swift"))
        XCTAssertTrue(reader.contains("supportsAdaptiveImageGlyph = true"), "Genmoji et l'onglet des stickers ne s'offrent qu'à un champ qui les accepte")
    }

    /// Le sticker se rend DÉTOURÉ par l'API du glyphe (jamais un décodage du HEIC, qui perdait la transparence), et
    /// garde son identifiant stable : renvoyé, il retrouve la même entrée de « Mes stickers ».
    func test_reader_rendersTheGlyphCutOut_andKeepsItsStableIdentity() throws {
        let reader = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerKeyboardStickers.swift"))
        XCTAssertTrue(reader.contains("glyph.image(forProposedSize:"), "le rendu détouré du glyphe")
        XCTAssertFalse(reader.contains("UIImage(data: data)"), "plus de décodage du HEIC")
        XCTAssertTrue(reader.contains("id = ComposerKeyboardSticker.libraryID(for: glyph.contentIdentifier)"), "l'identité stable, hachée, du sticker du clavier")
        XCTAssertTrue(reader.contains("StickerLibraryPaste.keep(image: sticker.image, id: sticker.id)"), "renvoyé, il retrouve son entrée")
    }

    /// L'identifiant du système n'est jamais un nom de fichier : il est haché, préfixé, stable.
    func test_libraryID_isHashedPrefixedAndStable() {
        let id = ComposerKeyboardSticker.libraryID(for: "../../etc/x")
        XCTAssertTrue(id.hasPrefix("kbd-"))
        XCTAssertEqual(id.count, 4 + 64)
        XCTAssertEqual(id, ComposerKeyboardSticker.libraryID(for: "../../etc/x"))
        XCTAssertNotEqual(id, ComposerKeyboardSticker.libraryID(for: "autre"))
        XCTAssertTrue(StickerLibraryStore.isSafeID(id))
    }
}

