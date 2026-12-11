import XCTest
@testable import MeeshySDK

/// #23147 (lot I-send) — un sticker choisi par sa RÉFÉRENCE part comme un message `sticker` : UNE référence,
/// AUCUNE pièce jointe, sur chaque corps (REST, socket, file durable, commentaire). La passerelle la prouve et
/// compose le texte ; l'emoji garde son glyphe et le type du message.
final class StickerReferenceSendTests: XCTestCase {

    private static func pack() throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "mee", rev: 3, key: "salut", alt: "👋", lang: "fr", slots: ["prenom": "Awa"])))
    }

    private static func user() throws -> StickerReference {
        .user(try XCTUnwrap(UserStickerRef(id: String(repeating: "a1", count: 16), alt: "Chat qui danse")))
    }

    private static func emoji() throws -> StickerReference {
        .emoji(try XCTUnwrap(EmojiStickerRef(glyph: "🎉")))
    }

    private func json(_ value: some Encodable) throws -> [String: Any] {
        try XCTUnwrap(try JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any])
    }

    // MARK: - Le sticker qui part

    func test_byReference_ofAPackItem_isTheReferenceAlone() throws {
        let sticker = MessageSticker.byReference(try Self.pack())

        XCTAssertEqual(sticker.ref, try Self.pack())
        XCTAssertNil(sticker.emoji, "une référence prouvée est TOUT le sticker : aucun emoji hérité à côté")
        XCTAssertNil(sticker.templateId)
        XCTAssertNil(sticker.stickerId)
        XCTAssertEqual(sticker.referenceMessageType, .sticker)
    }

    func test_byReference_ofAnEmoji_keepsItsGlyph_andTheMessageType() throws {
        let sticker = MessageSticker.byReference(try Self.emoji())

        XCTAssertEqual(sticker.emoji, "🎉")
        XCTAssertNil(sticker.referenceMessageType, "l'emoji garde le type du message, la passerelle relit sa clé")
    }

    func test_withoutReference_keepsTheLegacyDescriptor() {
        let sticker = MessageSticker(emoji: "🎉", stickerId: "6a0ad86a6e21a483b4443d12", ref: EmojiStickerRef(glyph: "🎉").map(StickerReference.emoji))

        XCTAssertNil(sticker.withoutReference.ref)
        XCTAssertEqual(sticker.withoutReference.emoji, "🎉")
        XCTAssertEqual(sticker.withoutReference.stickerId, "6a0ad86a6e21a483b4443d12")
    }

    // MARK: - REST

    func test_restBody_ofAReferenceSticker_declaresStickerType_andCarriesNoAttachment() throws {
        let request = SendMessageRequest(content: nil, clientMessageId: "cid_1", sticker: .byReference(try Self.pack()))

        let body = try json(request)
        XCTAssertEqual(body["messageType"] as? String, "sticker")
        XCTAssertNil(body["attachmentIds"], "zéro pièce jointe")
        XCTAssertNil(body["content"], "le texte est composé par la passerelle")
        let ref = try XCTUnwrap((body["sticker"] as? [String: Any])?["ref"] as? [String: Any])
        XCTAssertEqual(ref["kind"] as? String, "pack")
        XCTAssertEqual(ref["pack"] as? String, "mee")
        XCTAssertEqual(ref["rev"] as? Int, 3)
        XCTAssertEqual(ref["key"] as? String, "salut")
    }

    func test_restBody_ofAUserSticker_declaresStickerType() throws {
        let request = SendMessageRequest(content: nil, clientMessageId: "cid_2", sticker: .byReference(try Self.user()))

        let body = try json(request)
        XCTAssertEqual(body["messageType"] as? String, "sticker")
        XCTAssertEqual(((body["sticker"] as? [String: Any])?["ref"] as? [String: Any])?["kind"] as? String, "user")
    }

    func test_restBody_withoutReference_declaresNoType() throws {
        let plain = try json(SendMessageRequest(content: "salut", clientMessageId: "cid_3"))
        let emoji = try json(SendMessageRequest(content: nil, clientMessageId: "cid_4", sticker: .byReference(try Self.emoji())))

        XCTAssertNil(plain["messageType"])
        XCTAssertNil(emoji["messageType"])
    }

    // MARK: - Socket

    func test_socketSticker_carriesTheReferenceUnderRef() throws {
        let dict = MessageSocketManager.stickerSocketPayload(.byReference(try Self.pack()))

        let ref = try XCTUnwrap(dict["ref"] as? [String: Any])
        XCTAssertEqual(ref["kind"] as? String, "pack")
        XCTAssertEqual(ref["slots"] as? [String: String], ["prenom": "Awa"])
        XCTAssertEqual(dict.keys.sorted(), ["ref"], "rien à côté de la référence")
    }

    func test_socketSticker_ofAnEmoji_travelsByItsGlyph() throws {
        let dict = MessageSocketManager.stickerSocketPayload(.byReference(try Self.emoji()))

        XCTAssertEqual(dict.keys.sorted(), ["emoji"])
    }

    // MARK: - Bulle optimiste

    func test_optimisticType_ofAReferenceSticker_isSticker() throws {
        let outgoing = OutgoingMessage(
            conversationId: ConversationID("c1"), content: "", relation: .none,
            attachments: OutgoingAttachments(ids: nil, previews: nil), sticker: .byReference(try Self.pack())
        )

        XCTAssertEqual(outgoing.optimisticMessageType, .sticker)
    }

    // MARK: - File durable

    func test_offlineItem_carriesTheReference_throughItsRoundTrip() throws {
        let item = OfflineQueueItem(conversationId: "c1", content: "", clientMessageId: "cid_5",
                                    sticker: .byReference(try Self.pack()))

        let decoded = try JSONDecoder().decode(OfflineQueueItem.self, from: JSONEncoder().encode(item))

        XCTAssertEqual(decoded.sticker?.ref, try Self.pack())
        XCTAssertEqual(decoded.clientMessageId, "cid_5", "le rejeu garde la clé de l'envoi")
    }

    func test_commentPayload_carriesTheReference_andAnOldLineDecodesWithout() throws {
        let payload = CreateCommentPayload(clientMutationId: "cmid_1", postId: "p1", parentCommentId: nil, content: "",
                                           originalLanguage: "fr", authorId: "u1", sticker: .byReference(try Self.pack()))
        let decoded = try JSONDecoder().decode(CreateCommentPayload.self, from: JSONEncoder().encode(payload))
        XCTAssertEqual(decoded.sticker?.ref, try Self.pack())

        let old = #"{"clientMutationId":"cmid_2","postId":"p1","content":"salut","authorId":"u1"}"#
        let legacy = try JSONDecoder().decode(CreateCommentPayload.self, from: Data(old.utf8))
        XCTAssertNil(legacy.sticker, "une ligne gravée avant le champ se relit sans sticker")
        XCTAssertEqual(legacy.content, "salut")
    }
}
