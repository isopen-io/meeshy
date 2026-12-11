import XCTest
@testable import MeeshyUI
@testable import MeeshySDK

/// #23147 (lot I-picker) — un sticker choisi PAR SA RÉFÉRENCE se pose sur la scène : la référence est écrite dans
/// `currentEffects`, la seule source de vérité de la scène, et c'est elle que la publication encode.
@MainActor
final class StoryComposerStickerReferencePoseTests: XCTestCase {

    private func packRef(slots: [String: String] = [:]) throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "chats-mignons", rev: 3, key: "carte", alt: "Carte", slots: slots)))
    }

    private func encodedStickers(_ vm: StoryComposerViewModel) throws -> [[String: Any]] {
        let data = try JSONEncoder().encode(vm.currentEffects)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(object["stickerObjects"] as? [[String: Any]])
    }

    func test_addStickerReference_writesTheReferenceInTheEncodedScene() throws {
        let vm = StoryComposerViewModel()

        let sticker = try XCTUnwrap(vm.addSticker(reference: try packRef(slots: ["prenom": "Mia"])))

        let encoded = try XCTUnwrap(try encodedStickers(vm).first)
        let ref = try XCTUnwrap(encoded["ref"] as? [String: Any])
        XCTAssertEqual(ref["kind"] as? String, "pack")
        XCTAssertEqual(ref["pack"] as? String, "chats-mignons")
        XCTAssertEqual(ref["key"] as? String, "carte")
        XCTAssertEqual(ref["slots"] as? [String: String], ["prenom": "Mia"])
        XCTAssertEqual(vm.selectedElementId, sticker.id, "poser sélectionne")
        XCTAssertEqual(sticker.emoji, StorySticker.imageFallbackEmoji, "un lecteur sans la référence voit un repli")
    }

    func test_addStickerReference_anEmojiKeepsItsGlyph_andPosesLarge() throws {
        let vm = StoryComposerViewModel()
        let emoji = StickerReference.emoji(try XCTUnwrap(EmojiStickerRef(glyph: "🎉")))

        let sticker = try XCTUnwrap(vm.addSticker(reference: emoji))

        XCTAssertEqual(sticker.emoji, "🎉")
        XCTAssertEqual(sticker.ref, emoji)
        XCTAssertEqual(sticker.scale, StorySticker.posedScale)
        let encoded = try XCTUnwrap(try encodedStickers(vm).first)
        XCTAssertEqual((encoded["ref"] as? [String: Any])?["kind"] as? String, "emoji")
    }

    func test_addStickerReference_anItemWithWrittenZones_keepsTheReferenceScale() throws {
        let vm = StoryComposerViewModel()

        let plain = try XCTUnwrap(vm.addSticker(reference: try packRef()))
        let written = try XCTUnwrap(vm.addSticker(reference: try packRef(slots: ["prenom": "Mia"])))

        XCTAssertEqual(plain.scale, StorySticker.posedScale)
        XCTAssertEqual(written.scale, 1.0)
    }

    func test_addStickerReference_placesItLikeAnEmojiSticker() throws {
        let emojiPose = StoryComposerViewModel()
        let refPose = StoryComposerViewModel()

        let emojiSticker = try XCTUnwrap(emojiPose.addSticker(emoji: "🌍"))
        let refSticker = try XCTUnwrap(refPose.addSticker(reference: try packRef()))

        XCTAssertEqual(refSticker.x, emojiSticker.x)
        XCTAssertEqual(refSticker.y, emojiSticker.y)
        XCTAssertEqual(refSticker.baseSize, emojiSticker.baseSize)
        XCTAssertEqual(refPose.zIndex(for: refSticker.id), emojiPose.zIndex(for: emojiSticker.id))
    }
}
