import XCTest
@testable import MeeshySDK

/// Le sticker d'un commentaire (#23513, contrat passerelle #23325) : servi sous
/// `sticker` à la même forme que celui d'un message, il traverse l'API, le
/// domaine, le cache et la charge de la file sans se perdre — et un sticker
/// illisible ne fait jamais tomber le commentaire qui le porte.
final class CommentStickerFieldTests: XCTestCase {

    private func comment(sticker: String) -> String {
        """
        {
          "id": "c1",
          "content": "",
          "createdAt": "2026-12-12T08:00:00Z",
          "author": { "id": "u1", "name": "Marie", "username": "marie" },
          "sticker": \(sticker)
        }
        """
    }

    private func decode(_ json: String) throws -> APIPostComment {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(APIPostComment.self, from: Data(json.utf8))
    }

    func test_decode_servedEmojiReference_drawsItsGlyph() throws {
        let api = try decode(comment(sticker: #"{ "emoji": "🔥", "ref": { "kind": "emoji", "key": "1f525" } }"#))

        XCTAssertEqual(api.postedSticker?.displayedEmoji, "🔥")
        XCTAssertEqual(api.postedSticker?.ref, EmojiStickerRef(key: "1f525").map(StickerReference.emoji))
    }

    func test_decode_unreadableSticker_keepsTheComment() throws {
        let api = try decode(comment(sticker: #"{ "templateId": 42 }"#))

        XCTAssertEqual(api.id, "c1")
        XCTAssertNil(api.postedSticker)
    }

    func test_decode_stickerWithNothingToDraw_isAbsent() throws {
        let api = try decode(comment(sticker: #"{ "slots": {} }"#))

        XCTAssertNil(api.postedSticker)
    }

    func test_codable_feedCommentRoundTrip_keepsTheSticker() throws {
        let comment = FeedComment(author: "Marie", content: "", sticker: .emoji("🔥"))

        let decoded = try JSONDecoder().decode(FeedComment.self, from: JSONEncoder().encode(comment))

        XCTAssertEqual(decoded.sticker, .emoji("🔥"))
    }

    func test_withEditedContent_keepsTheSticker() {
        let comment = FeedComment(author: "Marie", content: "avant", sticker: .emoji("🔥"))

        XCTAssertEqual(comment.withEditedContent("après", effectFlags: 0).sticker, .emoji("🔥"))
    }

    func test_codable_queuedPayloadRoundTrip_keepsTheSticker() throws {
        let payload = CreateCommentPayload(
            clientMutationId: "cm1", postId: "p1", parentCommentId: nil, content: "",
            originalLanguage: "fr", authorId: "u1", sticker: .emoji("🔥"))

        let decoded = try JSONDecoder().decode(CreateCommentPayload.self, from: JSONEncoder().encode(payload))

        XCTAssertEqual(decoded.sticker, .emoji("🔥"))
    }
}
