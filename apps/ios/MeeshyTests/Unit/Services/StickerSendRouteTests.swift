import XCTest
import MeeshySDK
@testable import Meeshy

/// #23147 : un sticker que tout lecteur dessine depuis sa RÉFÉRENCE part sans
/// aucun octet téléversé ; le reste garde l'image rendue, et une conversation
/// chiffrée ne reçoit jamais la référence en clair.
final class StickerSendRouteTests: XCTestCase {

    func test_route_emojiWithReference_outsideEndToEnd_travelsByReference() {
        let sticker = MessageSticker.emoji("👋")
        XCTAssertEqual(StickerSendRoute.route(for: sticker, endToEnd: false), .reference(sticker))
    }

    func test_route_emojiWithReference_inEndToEnd_travelsSealed_neverInClear() throws {
        let ref = try XCTUnwrap(MessageSticker.emoji("👋").ref)
        XCTAssertEqual(StickerSendRoute.route(for: .emoji("👋"), endToEnd: true), .sealed(ref))
    }

    func test_route_templateDescriptor_keepsThePicturePath() {
        let sticker = MessageSticker(templateId: "love.heart", slots: ["name": "Ada"])
        XCTAssertEqual(StickerSendRoute.route(for: sticker, endToEnd: false), .picture)
    }

    func test_route_librarySticker_keepsThePicturePath() {
        XCTAssertEqual(StickerSendRoute.route(for: MessageSticker(stickerId: "507f1f77bcf86cd799439011"), endToEnd: false), .picture)
    }

    func test_route_emojiWithoutReference_keepsThePicturePath() {
        XCTAssertEqual(StickerSendRoute.route(for: MessageSticker(emoji: "👋"), endToEnd: false), .picture)
    }

    func test_route_noDescriptor_keepsThePicturePath() {
        XCTAssertEqual(StickerSendRoute.route(for: nil, endToEnd: false), .picture)
    }

    // MARK: - Référence de pack, de bibliothèque ou de fournisseur (#23147, I-send)

    private func packSticker() throws -> MessageSticker {
        .byReference(.pack(try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "salut", alt: "👋"))))
    }

    func test_route_packReference_outsideEndToEnd_travelsByReference() throws {
        let sticker = try packSticker()
        XCTAssertEqual(StickerSendRoute.route(for: sticker, endToEnd: false), .reference(sticker))
    }

    func test_route_userReference_outsideEndToEnd_travelsByReference() throws {
        let sticker = MessageSticker.byReference(.user(try XCTUnwrap(UserStickerRef(id: String(repeating: "b2", count: 16), alt: "🐱"))))
        XCTAssertEqual(StickerSendRoute.route(for: sticker, endToEnd: false), .reference(sticker))
    }

    func test_route_packReference_inEndToEnd_travelsSealed_neverInClear() throws {
        let sticker = try packSticker()
        XCTAssertEqual(StickerSendRoute.route(for: sticker, endToEnd: true), .sealed(try XCTUnwrap(sticker.ref)))
    }

    func test_route_animatedReference_inEndToEnd_keepsThePicturePath_asTheGateWould() throws {
        let ref = try XCTUnwrap(try packSticker().ref)
        XCTAssertEqual(StickerSendRoute.route(for: MessageSticker(animation: .pulse, ref: ref), endToEnd: true), .picture,
                       "le mouvement ne voyage pas dans le contenu scellé : la garde d'envoi le refuserait")
    }

    func test_route_userReference_inEndToEnd_keepsThePicturePath_untilIssue10789() throws {
        let sticker = MessageSticker.byReference(.user(try XCTUnwrap(UserStickerRef(id: String(repeating: "b2", count: 16), alt: "🐱"))))
        XCTAssertEqual(StickerSendRoute.route(for: sticker, endToEnd: true), .picture)
    }

    func test_route_packReference_withALegacyEmoji_keepsThePicturePath() throws {
        let ref = try XCTUnwrap(try packSticker().ref)
        XCTAssertEqual(StickerSendRoute.route(for: MessageSticker(emoji: "👋", ref: ref), endToEnd: false), .picture,
                       "la passerelle refuse une référence prouvée posée à côté d'un descripteur hérité")
    }

    func test_outgoing_packReference_isAStickerMessage_withoutAttachment() throws {
        let outgoing = StickerSendRoute.outgoing(
            sticker: try packSticker(), conversationId: ConversationID("c1"),
            relation: .none, protection: nil, originalLanguage: "fr"
        )
        XCTAssertEqual(outgoing.optimisticMessageType, .sticker)
        XCTAssertNil(outgoing.attachments.ids)
        XCTAssertTrue(SendEligibility.canSend(text: outgoing.text, attachmentIds: [], location: nil, sticker: outgoing.sticker))
    }

    func test_outgoing_byReference_carriesNoAttachment() {
        let sticker = MessageSticker.emoji("🎉")
        let outgoing = StickerSendRoute.outgoing(
            sticker: sticker, conversationId: ConversationID("c1"),
            relation: .none, protection: nil, originalLanguage: "fr"
        )
        XCTAssertEqual(outgoing.sticker, sticker)
        XCTAssertEqual(outgoing.attachments.ids ?? [], [])
        XCTAssertEqual(outgoing.attachments.previews?.count ?? 0, 0)
        XCTAssertEqual(outgoing.content, "")
        XCTAssertTrue(SendEligibility.canSend(text: outgoing.text, attachmentIds: outgoing.attachments.ids ?? [], location: nil, sticker: outgoing.sticker))
    }
}
