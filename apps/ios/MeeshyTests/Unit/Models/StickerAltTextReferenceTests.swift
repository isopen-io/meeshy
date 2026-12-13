import XCTest
import MeeshySDK
@testable import Meeshy

/// **#23147, lot I3 — le texte d'un sticker par RÉFÉRENCE.** Les textes de ses zones, sinon l'emoji que la
/// référence peut montrer hors de sa vue ; jamais le texte alternatif d'un sticker de bibliothèque, qui est écrit
/// par quelqu'un (la règle de la bannière, `stickerDetailOf` de la passerelle).
final class StickerAltTextReferenceTests: XCTestCase {

    func test_packReference_isDescribedByItsZoneTexts() throws {
        let ref = try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "carte", alt: "💌",
                                               slots: ["prenom": "Léa", "date": "12 mai"]))
        XCTAssertEqual(StickerAltText.describe(MessageSticker(ref: .pack(ref))), "12 mai Léa")
    }

    func test_packReference_withoutTexts_isDescribedByItsEmojiAlt() throws {
        let ref = try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "salut", alt: "👋"))
        XCTAssertEqual(StickerAltText.describe(MessageSticker(ref: .pack(ref))), "👋")
    }

    func test_libraryReference_keepsItsWrittenAltInsideItsView() throws {
        let ref = try XCTUnwrap(UserStickerRef(id: "0f1e2d3c4b5a69788796a5b4c3d2e1f0", alt: "mon chat"))
        XCTAssertNil(StickerAltText.describe(MessageSticker(ref: .user(ref))))
    }

    /// La passerelle projette l'alt d'un sticker de bibliothèque dans l'`emoji` hérité : en mots, il ne ressort pas.
    func test_libraryReference_doesNotFallBackToALegacyEmojiWrittenInWords() throws {
        let ref = try XCTUnwrap(UserStickerRef(id: "0f1e2d3c4b5a69788796a5b4c3d2e1f0", alt: "mon chat"))
        XCTAssertNil(StickerAltText.describe(MessageSticker(emoji: "mon chat", ref: .user(ref))))
        XCTAssertEqual(StickerAltText.describe(MessageSticker(emoji: "🐱", ref: .user(ref))), "🐱")
    }

    func test_legacyEmojiSticker_isUnchanged() {
        XCTAssertEqual(StickerAltText.describe(MessageSticker(emoji: "🎉")), "🎉")
    }
}
