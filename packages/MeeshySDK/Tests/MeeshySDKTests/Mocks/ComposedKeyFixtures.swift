import Foundation
@testable import MeeshySDK

/// Fixtures des tests dont la clé d'idempotence n'est pas l'objet (#6915).
///
/// En production, `SendMessageRequest` et `OfflineQueueItem` EXIGENT la clé de
/// la composition : aucun initialiseur n'en fabrique une en route. Ces
/// surcharges, propres à la cible de test, composent un message neuf pour
/// chaque fixture ; un test qui parle de la clé la passe explicitement.
extension SendMessageRequest {
    init(
        content: String?, originalLanguage: String? = nil, replyToId: String? = nil, storyReplyToId: String? = nil,
        forwardedFromId: String? = nil, forwardedFromConversationId: String? = nil, attachmentIds: [String]? = nil,
        expiresAt: Date? = nil, ephemeralDuration: Int? = nil, isViewOnce: Bool? = nil, maxViewOnceCount: Int? = nil,
        isBlurred: Bool? = nil, effectFlags: UInt32? = nil, isEncrypted: Bool? = nil, encryptionMode: String? = nil,
        location: SharedPlace? = nil, copyAttachmentsFromMessageId: String? = nil, sticker: MessageSticker? = nil,
        attachmentReplyTo: QuotedAttachmentSend? = nil, forwardedAttachmentIds: [String]? = nil
    ) {
        self.init(
            content: content, originalLanguage: originalLanguage, replyToId: replyToId, storyReplyToId: storyReplyToId,
            forwardedFromId: forwardedFromId, forwardedFromConversationId: forwardedFromConversationId,
            attachmentIds: attachmentIds, expiresAt: expiresAt, ephemeralDuration: ephemeralDuration,
            isViewOnce: isViewOnce, maxViewOnceCount: maxViewOnceCount, isBlurred: isBlurred, effectFlags: effectFlags,
            isEncrypted: isEncrypted, encryptionMode: encryptionMode, clientMessageId: ClientMessageId.generate(),
            location: location, copyAttachmentsFromMessageId: copyAttachmentsFromMessageId, sticker: sticker,
            attachmentReplyTo: attachmentReplyTo, forwardedAttachmentIds: forwardedAttachmentIds
        )
    }
}

extension OfflineQueueItem {
    init(
        conversationId: String, content: String, originalLanguage: String? = nil, replyToId: String? = nil,
        storyReplyToId: String? = nil, forwardedFromId: String? = nil, forwardedFromConversationId: String? = nil,
        attachmentIds: [String]? = nil, attachmentKinds: [String]? = nil, localAudioPath: String? = nil,
        localAudioPaths: [String]? = nil, localMediaPaths: [String]? = nil, localMediaOriginalNames: [String?]? = nil,
        location: SharedPlace? = nil, sticker: MessageSticker? = nil, copyAttachmentsFromClientMessageId: String? = nil,
        copyAttachmentsFromServerMessageId: String? = nil, attachmentReplyTo: String? = nil,
        forwardedAttachmentIds: [String]? = nil, protection: MessageProtectionIntent = .none
    ) {
        self.init(
            conversationId: conversationId, content: content, clientMessageId: ClientMessageId.generate(),
            originalLanguage: originalLanguage, replyToId: replyToId, storyReplyToId: storyReplyToId,
            forwardedFromId: forwardedFromId, forwardedFromConversationId: forwardedFromConversationId,
            attachmentIds: attachmentIds, attachmentKinds: attachmentKinds, localAudioPath: localAudioPath,
            localAudioPaths: localAudioPaths, localMediaPaths: localMediaPaths,
            localMediaOriginalNames: localMediaOriginalNames, location: location, sticker: sticker,
            copyAttachmentsFromClientMessageId: copyAttachmentsFromClientMessageId,
            copyAttachmentsFromServerMessageId: copyAttachmentsFromServerMessageId,
            attachmentReplyTo: attachmentReplyTo, forwardedAttachmentIds: forwardedAttachmentIds, protection: protection
        )
    }
}
