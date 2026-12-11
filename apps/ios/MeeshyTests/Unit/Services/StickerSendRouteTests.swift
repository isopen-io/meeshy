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

    func test_route_emojiWithReference_inEndToEnd_keepsThePicturePath() {
        XCTAssertEqual(StickerSendRoute.route(for: .emoji("👋"), endToEnd: true), .picture)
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
