import XCTest
@testable import MeeshyUI
@testable import MeeshySDK

/// #23147 (lot I-picker) — un sticker choisi PAR SA RÉFÉRENCE se pose sur la scène : la référence est écrite dans
/// `currentEffects`, la seule source de vérité de la scène, et c'est elle que le fil (canvas v3) emporte. Un item de
/// pack ou de bibliothèque ne porte AUCUN emoji de repli : la passerelle y projette l'`alt` du manifeste
/// (`canvasStickerRefs.ts`, `legacyEmojiOf`), ce qu'un 🖼️ posé par le client empêcherait.
@MainActor
final class StoryComposerStickerReferencePoseTests: XCTestCase {

    private func packRef(slots: [String: String] = [:]) throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "chats-mignons", rev: 3, key: "carte", alt: "Carte", slots: slots)))
    }

    /// La charge v3 du premier sticker de la première scène, telle qu'elle part au fil.
    private func wirePayload(_ vm: StoryComposerViewModel) throws -> [String: Any] {
        let data = try JSONEncoder().encode(vm.currentEffects)
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let scenes = try XCTUnwrap(json["scenes"] as? [[String: Any]])
        let objects = try XCTUnwrap(scenes.first?["objects"] as? [[String: Any]])
        let sticker = try XCTUnwrap(objects.first { $0["kind"] as? String == "sticker" })
        return try XCTUnwrap(sticker["payload"] as? [String: Any])
    }

    func test_addStickerReference_writesTheReferenceOnTheWire_andLeavesTheFallbackToTheGateway() throws {
        let vm = StoryComposerViewModel()

        let sticker = try XCTUnwrap(vm.addSticker(reference: try packRef(slots: ["prenom": "Mia"])))

        let payload = try wirePayload(vm)
        let ref = try XCTUnwrap(payload["ref"] as? [String: Any])
        XCTAssertEqual(ref["kind"] as? String, "pack")
        XCTAssertEqual(ref["pack"] as? String, "chats-mignons")
        XCTAssertEqual(ref["key"] as? String, "carte")
        XCTAssertEqual(ref["slots"] as? [String: String], ["prenom": "Mia"])
        XCTAssertNil(payload["emoji"], "la clé est OMISE : la passerelle projette l'alt du manifeste")
        XCTAssertEqual(sticker.emoji, "")
        XCTAssertEqual(vm.selectedElementId, sticker.id, "poser sélectionne")
    }

    func test_aPackReferenceWithoutFallback_survivesTheWireRoundTrip() throws {
        let vm = StoryComposerViewModel()
        let reference = try packRef()
        _ = try XCTUnwrap(vm.addSticker(reference: reference))

        let document = try JSONDecoder().decode(CanvasV3.self, from: JSONEncoder().encode(vm.currentEffects))
        let back = try XCTUnwrap(StoryEffects(rendering: document, sceneIndex: 0).stickerObjects?.first)

        XCTAssertEqual(back.ref, reference, "sans repli, un sticker par référence n'est jamais rejeté à la lecture")
        XCTAssertEqual(back.emoji, "")
    }

    func test_addStickerReference_anEmojiKeepsItsGlyph() throws {
        let vm = StoryComposerViewModel()
        let emoji = StickerReference.emoji(try XCTUnwrap(EmojiStickerRef(glyph: "🎉")))

        let sticker = try XCTUnwrap(vm.addSticker(reference: emoji, scale: StorySticker.posedScale))

        XCTAssertEqual(sticker.emoji, "🎉")
        XCTAssertEqual(sticker.ref, emoji)
        let payload = try wirePayload(vm)
        XCTAssertEqual(payload["emoji"] as? String, "🎉")
        XCTAssertEqual((payload["ref"] as? [String: Any])?["kind"] as? String, "emoji")
    }

    /// L'échelle vient du site qui connaît l'item : la vue modèle ne la devine pas d'après les textes saisis.
    func test_addStickerReference_takesTheScaleItIsGiven_andDefaultsToTheReferenceScale() throws {
        let vm = StoryComposerViewModel()

        let large = try XCTUnwrap(vm.addSticker(reference: try packRef(), scale: StorySticker.posedScale))
        let template = try XCTUnwrap(vm.addSticker(reference: try packRef()))

        XCTAssertEqual(large.scale, StorySticker.posedScale)
        XCTAssertEqual(template.scale, StorySticker.referenceScale)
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
