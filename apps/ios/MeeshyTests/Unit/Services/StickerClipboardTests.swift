import XCTest
import MeeshySDK
@testable import Meeshy

/// #23150 : « Copier » d'un sticker met une IMAGE au presse-papiers.
@MainActor
final class StickerClipboardTests: XCTestCase {

    private func makeImage(fileUrl: String = "https://cdn.example/sticker.png") -> MeeshyMessageAttachment {
        MeeshyMessageAttachment(
            id: "att1", messageId: "m1", fileName: "sticker.png", originalName: "sticker.png",
            mimeType: "image/png", fileSize: 2048, filePath: "", fileUrl: fileUrl,
            uploadedBy: "u2", createdAt: Date(timeIntervalSince1970: 0)
        )
    }

    private func makeMessage(content: String = "", attachments: [MeeshyMessageAttachment] = [],
                             sticker: MessageSticker?) -> MeeshyMessage {
        MeeshyMessage(
            id: "m1", conversationId: "c1", senderId: "u2", content: content,
            originalLanguage: "fr", attachments: attachments,
            senderName: "Bob", cachedTimeString: "12:34", sticker: sticker
        )
    }

    func test_source_stickerWithPicture_copiesThePicture() {
        let message = makeMessage(attachments: [makeImage()], sticker: MessageSticker(templateId: "pack.chats.c1", emoji: "🐱"))
        XCTAssertEqual(StickerClipboard.source(of: message), .picture(urlString: "https://cdn.example/sticker.png"))
    }

    func test_source_stickerByReferenceOnly_copiesItsGlyph() {
        let message = makeMessage(sticker: MessageSticker(ref: EmojiStickerRef(key: "1f44b").map(StickerReference.emoji)))
        XCTAssertEqual(StickerClipboard.source(of: message), .emoji("👋"))
    }

    func test_source_noSticker_copiesNothing() {
        XCTAssertNil(StickerClipboard.source(of: makeMessage(attachments: [makeImage()], sticker: nil)))
    }

    func test_copiesAsSticker_textMessageCarryingASticker_staysText() {
        XCTAssertFalse(StickerClipboard.copiesAsSticker(makeMessage(content: "salut", sticker: .emoji("👋"))))
        XCTAssertTrue(StickerClipboard.copiesAsSticker(makeMessage(sticker: .emoji("👋"))))
    }

    func test_copySticker_putsAnImageOnThePasteboard() async {
        let pasteboard = UIPasteboard.withUniqueName()
        defer { UIPasteboard.remove(withName: pasteboard.name) }
        let copied = await MessageExitTransport.copySticker(makeMessage(sticker: .emoji("🎉")), to: pasteboard)
        XCTAssertTrue(copied)
        XCTAssertNotNil(pasteboard.image)
    }

    func test_menu_offersCopyForASticker() {
        let ctx = MessageMenuContext(isMine: false, canEdit: false, canDelete: false,
                                     hasText: false, hasMedia: false, hasTimebasedMedia: false,
                                     isPinned: false, isStarred: false, isEdited: false,
                                     hasEditRevisions: false, saveableAttachmentCount: 0,
                                     stickerFavorite: nil, isSticker: true, stickerAddable: false,
                                     exits: .unrestricted, isBlurred: false)
        XCTAssertTrue(MessageActionResolver.primaryActions(ctx).contains(.copy))
        let moreItems = MessageActionResolver.moreSections(ctx).flatMap { section -> [MoreItem] in
            if case .actions(let items) = section { return items }
            return []
        }
        XCTAssertTrue(moreItems.contains(.copy))
    }
}
