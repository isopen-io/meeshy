import Foundation
import XCTest
@testable import MeeshySDK

/// **#23147, lot I3 — ce que disent d'un sticker par référence les surfaces qui ne le dessinent pas** : la ligne
/// de liste, la carte d'un message, un commentaire. Un `alt` ne sort de la vue du sticker que s'il n'est QUE des
/// emoji (la règle de la bannière, `stickerDetailOf` de la passerelle) ; le texte alternatif d'un sticker de
/// bibliothèque reste dans sa vue.
final class StickerReferenceSurfacesTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_790_000_000)

    private func packRef(alt: String = "👋") throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "salut", alt: alt)))
    }

    private func userRef() throws -> StickerReference {
        .user(try XCTUnwrap(UserStickerRef(id: "0f1e2d3c4b5a69788796a5b4c3d2e1f0", alt: "mon chat")))
    }

    // MARK: - La règle de l'emoji

    func test_emojiAlt_followsTheBannerRule() throws {
        XCTAssertEqual(try packRef().emojiAlt, "👋")
        XCTAssertNil(try packRef(alt: "salut").emojiAlt, "un alt écrit en mots ne sort pas de la vue")
        XCTAssertNil(try userRef().emojiAlt, "le texte alternatif d'un sticker de bibliothèque ne sort jamais")
        XCTAssertEqual(EmojiStickerRef(glyph: "🎉").map(StickerReference.emoji)?.emojiAlt, "🎉")
    }

    // MARK: - La ligne de liste

    private func compose(sticker: ConversationPreviewSticker) -> ConversationPreview {
        var row = MeeshyConversation(id: "conv-1", identifier: "conv-1", type: .group,
                                     lastMessageAt: now.addingTimeInterval(-60),
                                     lastMessagePreview: "", lastMessageId: "m-1")
        row.lastMessageSenderName = "Alice"
        row.lastMessageNature = LastMessageNature(messageType: "sticker", sticker: sticker)
        let input = ConversationPreviewInput(conversation: row, viewerId: "u-me", language: "fr",
                                             preferredLanguages: ["fr"], now: now, typing: nil, draft: nil)
        return ConversationPreviewComposer.compose(input, strings: ConversationPreviewStrings(language: "fr") { $0.rawValue })
    }

    func test_previewLine_saysStickerThenTheEmojiAlt_ofAPackReference() throws {
        let json = #"{"emoji":"👋","ref":{"kind":"pack","pack":"mee","rev":1,"key":"salut","alt":"👋"}}"#
        let sticker = try JSONDecoder().decode(ConversationPreviewSticker.self, from: Data(json.utf8))

        let preview = compose(sticker: sticker)

        XCTAssertEqual(preview.icon, .sticker)
        XCTAssertEqual(preview.segments, [.label("attachment.sticker"), .label("👋")])
    }

    func test_previewLine_saysOnlySticker_forALibraryReference() throws {
        let json = #"{"ref":{"kind":"user","id":"0f1e2d3c4b5a69788796a5b4c3d2e1f0","alt":"mon chat"}}"#
        let sticker = try JSONDecoder().decode(ConversationPreviewSticker.self, from: Data(json.utf8))

        XCTAssertNil(sticker.alt)
        XCTAssertEqual(compose(sticker: sticker).segments, [.label("attachment.sticker")])
    }

    func test_previewLine_ofALegacySticker_isUnchanged() {
        XCTAssertEqual(compose(sticker: ConversationPreviewSticker(templateId: "love.since", emoji: "💞")).segments,
                       [.label("attachment.sticker")])
    }

    // MARK: - La carte d'un message

    func test_cardText_saysStickerThenTheEmojiAlt_thenTheTextsItCarries() throws {
        XCTAssertEqual(MessageCardSticker.referenceText(try packRef(), label: "Sticker", content: ""), "Sticker · 👋")
        XCTAssertEqual(MessageCardSticker.referenceText(try packRef(), label: "Sticker", content: "Joyeux anniversaire"),
                       "Sticker · 👋 · Joyeux anniversaire")
        XCTAssertEqual(MessageCardSticker.referenceText(try userRef(), label: "Figurinha", content: nil), "Figurinha")
    }

    // MARK: - Un commentaire

    func test_comment_decodesItsStickerReference_andKeepsItThroughTheCache() throws {
        let json = #"""
        {"id":"c1","content":"","createdAt":"2026-12-10T10:00:00Z",
         "author":{"id":"u1","username":"lea","displayName":"Léa"},
         "sticker":{"emoji":"👋","ref":{"kind":"pack","pack":"mee","rev":1,"key":"salut","alt":"👋"}}}
        """#
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let comment = try decoder.decode(APIPostComment.self, from: Data(json.utf8))

        XCTAssertEqual(comment.stickerReference, try packRef())

        var feed = FeedComment(id: comment.id, author: "Léa", content: comment.content)
        feed.stickerRef = comment.stickerReference
        let cached = try JSONDecoder().decode(FeedComment.self, from: JSONEncoder().encode(feed))
        XCTAssertEqual(cached.stickerRef, try packRef())
    }

    func test_comment_withAnUnreadableSticker_isStillDecoded() throws {
        let json = #"""
        {"id":"c2","content":"Salut","createdAt":"2026-12-10T10:00:00Z",
         "author":{"id":"u1","username":"lea","displayName":"Léa"},
         "sticker":"pas un sticker"}
        """#
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let comment = try decoder.decode(APIPostComment.self, from: Data(json.utf8))

        XCTAssertNil(comment.stickerReference)
        XCTAssertEqual(comment.content, "Salut")
    }
}
