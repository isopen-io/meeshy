import XCTest
import MeeshySDK
@testable import Meeshy

/// Ce qu'un message qui part dépose dans les récents (#23181) : images, vidéos,
/// sons, sticker et émojis — une seule lecture du message, à son départ.
final class RecentUsageOutgoingTests: XCTestCase {

    private func outgoing(text: String = "", previews: [MeeshyMessageAttachment]? = nil,
                          sticker: MessageSticker? = nil, resent: Bool = false) -> OutgoingMessage {
        OutgoingMessage(
            conversationId: ConversationID("c1"), content: text, relation: .none,
            attachments: OutgoingAttachments(ids: previews?.map(\.id), previews: previews),
            reusedClientMessageId: resent ? MessageID("temp_1") : nil, sticker: sticker
        )
    }

    private func kinds(_ entries: [RecentUsageEntry]) -> [String] {
        entries.map { "\($0.kind.rawValue):\($0.id)" }
    }

    func test_attachments_mapToImageVideoAndSound() {
        let previews = [
            MeeshyMessageAttachment(id: "i1", mimeType: "image/jpeg", fileUrl: "https://x/i1.jpg"),
            MeeshyMessageAttachment(id: "v1", mimeType: "video/mp4", fileUrl: "https://x/v1.mp4", thumbnailUrl: "https://x/v1.jpg"),
            MeeshyMessageAttachment(id: "a1", mimeType: "audio/m4a"),
            MeeshyMessageAttachment(id: "d1", mimeType: "application/pdf")
        ]

        let entries = RecentUsageOutgoing.entries(for: outgoing(previews: previews))

        XCTAssertEqual(kinds(entries), ["image:i1", "video:v1", "sound:a1"])
        XCTAssertEqual(entries[1].thumbnailURL, "https://x/v1.jpg")
        XCTAssertEqual(entries[0].thumbnailURL, "https://x/i1.jpg")
    }

    func test_text_emojis_areRecordedInWritingOrder() {
        let entries = RecentUsageOutgoing.entries(for: outgoing(text: "Salut 🙂 ça va 🎉"))

        XCTAssertEqual(kinds(entries), ["emoji:🙂", "emoji:🎉"])
    }

    func test_sticker_isRecordedAsSticker_notAsItsImage() {
        let image = MeeshyMessageAttachment(id: "s-img", mimeType: "image/png", fileUrl: "https://x/s.png")
        let sticker = MessageSticker(stickerId: "lib42")

        let entries = RecentUsageOutgoing.entries(for: outgoing(previews: [image], sticker: sticker))

        XCTAssertEqual(kinds(entries), ["sticker:lib42"])
        XCTAssertEqual(entries.first?.thumbnailURL, "https://x/s.png")
    }

    func test_emojiSticker_recordsTheStickerAndTheEmoji() {
        let entries = RecentUsageOutgoing.entries(for: outgoing(sticker: MessageSticker(emoji: "🔥")))

        XCTAssertEqual(kinds(entries), ["sticker:🔥", "emoji:🔥"])
    }

    func test_mediaGroupOnItsOptimisticRow_stillRecords() {
        let image = MeeshyMessageAttachment(id: "srv1", mimeType: "image/png", fileUrl: "https://x/1.png")

        let entries = RecentUsageOutgoing.entries(for: outgoing(previews: [image], resent: true))

        XCTAssertEqual(kinds(entries), ["image:srv1"])
    }
}
