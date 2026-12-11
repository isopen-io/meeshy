import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **#23147, lot I3 — une bulle dessine un sticker PAR SA RÉFÉRENCE.** Un message dont le sticker porte une
/// référence (item de pack, sticker de bibliothèque, emoji) se rend par `StickerRefView` : c'est le premier rang
/// de `RenderSource.resolve`, avant tout chemin hérité. Un message HÉRITÉ (sans référence) garde exactement le
/// chemin d'hier. Le prisme passé à la vue est la descente STRICTE du lecteur.
@MainActor
final class BubbleStickerReferenceTests: XCTestCase {

    // MARK: - Fabriques

    private func packRef(key: String = "salut", alt: String = "👋", slots: [String: String] = [:]) -> PackStickerRef {
        guard let ref = PackStickerRef(pack: "mee", rev: 1, key: key, alt: alt, slots: slots) else {
            preconditionFailure("référence de pack refusée")
        }
        return ref
    }

    private func userRef() -> UserStickerRef {
        guard let ref = UserStickerRef(id: "0f1e2d3c4b5a69788796a5b4c3d2e1f0", alt: "🐱") else {
            preconditionFailure("référence de bibliothèque refusée")
        }
        return ref
    }

    private func makeMessage(sticker: MessageSticker?, attachments: [MeeshyMessageAttachment] = []) -> MeeshyMessage {
        MeeshyMessage(
            id: "m1", conversationId: "c1", senderId: "u2", content: "", originalLanguage: "fr",
            attachments: attachments, senderName: "Bob", cachedTimeString: "12:34", sticker: sticker
        )
    }

    private func build(_ message: MeeshyMessage) -> BubbleContent {
        BubbleContent(message: message, translations: [], preferredTranslation: nil, currentUserId: "u1")
    }

    private func source(_ sticker: BubbleContent.Sticker?, registryKnows: @escaping (String) -> Bool = { _ in false })
        -> BubbleSticker.RenderSource? {
        sticker.map { BubbleSticker.RenderSource.resolve(sticker: $0, registryKnows: registryKnows) }
    }

    // MARK: - Les références

    func test_packReference_rendersByReference_withoutAnyPicture() {
        let ref = StickerReference.pack(packRef())
        let content = build(makeMessage(sticker: MessageSticker(emoji: "👋", ref: ref)))

        XCTAssertEqual(content.sticker?.ref, ref)
        XCTAssertNil(content.sticker?.picture)
        XCTAssertEqual(source(content.sticker), .reference(ref))
    }

    func test_libraryReference_rendersByReference() {
        let ref = StickerReference.user(userRef())
        let content = build(makeMessage(sticker: MessageSticker(ref: ref)))

        XCTAssertEqual(source(content.sticker), .reference(ref),
                       "un sticker de bibliothèque servi par sa seule référence se dessine, il n'est pas absent")
    }

    /// La forme RÉELLE d'un sticker emoji envoyé par iOS : `MessageSticker.emoji(_:)` pose une référence emoji.
    /// Il garde le glyphe d'hier (118 pt, boîte de 80) : sa taille et son mouvement ne changent pas.
    func test_emojiReference_keepsTheLegacyGlyph() {
        let content = build(makeMessage(sticker: MessageSticker.emoji("🎉")))

        XCTAssertNotNil(content.sticker?.ref, "la forme réelle porte bien une référence emoji")
        XCTAssertEqual(source(content.sticker), .emoji("🎉"))
    }

    func test_reference_comesFirst_evenBeforeAKnownTemplate() {
        let ref = StickerReference.pack(packRef())
        let sticker = BubbleContent.Sticker(templateId: "love.since", slots: [:], animation: nil, emoji: "👋",
                                            picture: nil, ref: ref)

        XCTAssertEqual(source(sticker, registryKnows: { $0 == "love.since" }), .reference(ref))
    }

    func test_readerPrism_isCarriedToTheLeaf() {
        let ref = StickerReference.pack(packRef())
        let sticker = BubbleContent.resolveSticker(MessageSticker(ref: ref), attachments: [], readerPrism: ["de", "en"])

        XCTAssertEqual(sticker?.readerPrism, ["de", "en"])
    }

    // MARK: - L'héritage ne bouge pas

    /// L'emoji d'AVANT la référence (un descripteur sans `ref`) : le même glyphe, le même chemin.
    func test_emojiWithoutReference_keepsItsGlyphPath() {
        let content = build(makeMessage(sticker: MessageSticker(emoji: "🎉")))

        XCTAssertNil(content.sticker?.ref)
        XCTAssertEqual(source(content.sticker), .emoji("🎉"))
    }

    func test_legacyEmojiSticker_keepsItsGlyphPath() {
        let content = build(makeMessage(sticker: MessageSticker.emoji("🎉")))

        XCTAssertEqual(source(content.sticker), .emoji("🎉"))
    }

    func test_legacyTemplateSticker_keepsItsTemplatePath() {
        let sticker = MessageSticker(templateId: "love.since", slots: ["date": "12 mai"], emoji: "💞")
        let content = build(makeMessage(sticker: sticker))

        XCTAssertNil(content.sticker?.ref)
        XCTAssertEqual(source(content.sticker, registryKnows: { $0 == "love.since" }), .template(id: "love.since"))
    }

    func test_legacyLibrarySticker_withoutPicture_isStillAbsent() {
        XCTAssertNil(BubbleContent.resolveSticker(MessageSticker(stickerId: "6a0ad86a6e21a483b4443d12"), attachments: []))
    }

    // MARK: - La fusion d'items de pack

    func test_packFusion_drawsTheWholeStickerByReference_andKeepsItsSignature() {
        let whole = packRef(key: "bonne-nuit", alt: "🌙")
        let fusion = StickerFusion(
            combination: StickerCombination(key: "mee.calin", a: "mee/miaou", b: "mee/miaou", fusion: "mee/bonne-nuit"),
            authorAId: "u1", authorBId: "u2", authorAName: "Vous", authorBName: "Bob", fusionRef: whole
        )
        let sticker = BubbleContent.resolveSticker(
            MessageSticker(ref: .pack(packRef(key: "miaou", alt: "🐱"))), attachments: [],
            fusion: fusion, senderId: "u2", readerPrism: ["fr"]
        )

        XCTAssertEqual(sticker?.ref, .pack(whole))
        XCTAssertEqual(sticker?.fusion?.signature, "Vous + Bob")
        XCTAssertEqual(source(sticker), .reference(.pack(whole)))
    }

    // MARK: - VoiceOver

    func test_accessibilityLabel_saysTheAltThenTheZoneTexts() {
        let ref = StickerReference.pack(packRef(key: "carte", alt: "💌", slots: ["prenom": "Léa"]))
        let sticker = BubbleContent.Sticker(templateId: nil, slots: [:], animation: nil, emoji: "💌", picture: nil, ref: ref)

        XCTAssertEqual(BubbleSticker.accessibilityLabel(for: sticker), "💌, Léa")
    }
}
