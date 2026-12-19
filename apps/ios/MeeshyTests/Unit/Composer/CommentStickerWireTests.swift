import XCTest
import MeeshySDK
@testable import Meeshy

/// Ce qu'un commentaire envoie de son sticker (#23513, contrat #23325) : une
/// référence voyage SEULE, sans son image ; un descripteur hérité voyage avec
/// elle, en tête des pièces.
@MainActor
final class CommentStickerWireTests: XCTestCase {

    private func stickerPiece(_ sticker: MessageSticker?) -> ComposerAttachment {
        var piece = ComposerAttachment.image(url: URL(fileURLWithPath: "/tmp/sticker.png"))
        piece.sticker = sticker
        return piece
    }

    private func photo() -> ComposerAttachment {
        ComposerAttachment.image(url: URL(fileURLWithPath: "/tmp/photo.jpg"))
    }

    func test_plan_referenceAlone_travelsWithoutItsImage() {
        let plan = CommentStickerWire.plan(zone: [stickerPiece(.emoji("🔥"))], carriesPlaceOrCitation: false)

        XCTAssertEqual(plan.sticker, .emoji("🔥"))
        XCTAssertTrue(plan.pieces.isEmpty)
    }

    func test_plan_referenceBesideAPhoto_dropsTheReferenceAndSendsItsImageFirst() {
        let sticker = stickerPiece(.emoji("🔥"))
        let other = photo()

        let plan = CommentStickerWire.plan(zone: [other, sticker], carriesPlaceOrCitation: false)

        XCTAssertNil(plan.sticker?.ref)
        XCTAssertEqual(plan.sticker?.emoji, "🔥")
        XCTAssertEqual(plan.pieces.map(\.id), [sticker.id, other.id])
    }

    func test_plan_referenceBesideAPlace_dropsTheReferenceAndKeepsItsImage() {
        let sticker = stickerPiece(.emoji("🔥"))

        let plan = CommentStickerWire.plan(zone: [sticker], carriesPlaceOrCitation: true)

        XCTAssertNil(plan.sticker?.ref)
        XCTAssertEqual(plan.pieces.map(\.id), [sticker.id])
    }

    func test_plan_legacyDescriptor_travelsWithItsImage() {
        let descriptor = MessageSticker(templateId: "mee.coucou", emoji: "👋")
        let sticker = stickerPiece(descriptor)

        let plan = CommentStickerWire.plan(zone: [sticker], carriesPlaceOrCitation: false)

        XCTAssertEqual(plan.sticker, descriptor)
        XCTAssertEqual(plan.pieces.map(\.id), [sticker.id])
    }

    func test_plan_noSticker_sendsTheZoneAsIs() {
        let zone = [photo(), photo()]

        let plan = CommentStickerWire.plan(zone: zone, carriesPlaceOrCitation: false)

        XCTAssertNil(plan.sticker)
        XCTAssertEqual(plan.pieces.map(\.id), zone.map(\.id))
    }

    func test_plan_imageWithNothingToDraw_sendsAPlainImage() {
        let sticker = stickerPiece(MessageSticker(slots: [:]))

        let plan = CommentStickerWire.plan(zone: [sticker], carriesPlaceOrCitation: false)

        XCTAssertNil(plan.sticker)
        XCTAssertEqual(plan.pieces.map(\.id), [sticker.id])
    }

    func test_descriptor_emojiChoice_isItsReference() {
        XCTAssertEqual(CommentStickerPiece.descriptor(for: .emoji("🔥")), .emoji("🔥"))
    }

    func test_encoded_stickerOnlyComment_carriesTheReferenceAndNoPiece() throws {
        let payload = CreateCommentPayload(
            clientMutationId: "cm1", postId: "p1", parentCommentId: nil, content: "",
            originalLanguage: "fr", authorId: "u1", sticker: .emoji("🔥"))

        let body = try JSONSerialization.jsonObject(with: CreateCommentBody.encoded(for: payload)) as? [String: Any]
        let sticker = body?["sticker"] as? [String: Any]
        let ref = sticker?["ref"] as? [String: Any]

        XCTAssertEqual(ref?["kind"] as? String, "emoji")
        XCTAssertEqual(ref?["key"] as? String, "1f525")
        XCTAssertNil(body?["attachmentIds"])
    }
}
