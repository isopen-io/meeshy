import XCTest
import MeeshySDK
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
    /// garde sa clé de source stable (#23150) : renvoyé, il retrouve la même entrée de « Mes stickers ».
    func test_reader_rendersTheGlyphCutOut_andKeepsItsSourceKey() throws {
        let reader = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerKeyboardStickers.swift"))
        XCTAssertTrue(reader.contains("glyph.image(forProposedSize:"), "le rendu détouré du glyphe")
        XCTAssertFalse(reader.contains("UIImage(data: data)"), "plus de décodage du HEIC")
        XCTAssertTrue(reader.contains("Self.sourceKey(contentIdentifier: glyph.contentIdentifier"), "la clé genmoji: du glyphe")
        XCTAssertTrue(reader.contains("StickerLibraryPaste.keep(image: sticker.image, id: sticker.id)"), "renvoyé, il retrouve son entrée")
        XCTAssertFalse(reader.contains("\"kbd-\""), "l'identifiant local kbd- est remplacé par la clé de source")
    }

    /// La clé d'un glyphe est son identifiant de contenu ; hors bornes, l'empreinte de son rendu.
    func test_sourceKey_isTheGenmojiIdentifier_elseTheRenderedBytes() {
        XCTAssertEqual(ComposerKeyboardSticker.sourceKey(contentIdentifier: "ABC-1", rendered: { nil })?.rawValue, "genmoji:ABC-1")
        let rendered = Data([1, 2, 3])
        XCTAssertEqual(ComposerKeyboardSticker.sourceKey(contentIdentifier: "avec espace", rendered: { rendered }), StickerSourceKey.bytes(rendered))
        XCTAssertNil(ComposerKeyboardSticker.sourceKey(contentIdentifier: "avec espace", rendered: { nil }))
    }

    /// Le nom de fichier local dérive de la clé : jamais un chemin, stable d'un envoi à l'autre.
    func test_localFileName_isSafeAndStable() throws {
        let key = try XCTUnwrap(ComposerKeyboardSticker.sourceKey(contentIdentifier: "../../etc/x", rendered: { nil }))
        XCTAssertTrue(StickerLibraryStore.isSafeID(key.localFileName))
        XCTAssertEqual(key.localFileName, ComposerKeyboardSticker.sourceKey(contentIdentifier: "../../etc/x", rendered: { nil })?.localFileName)
    }
}
