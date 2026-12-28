import Foundation

/// Les constructeurs PURS de l'envoi : ce qui part sur le fil, ce qui va dans
/// la file, et quel transport a le droit de le porter.
extension OutgoingMessage {

    /// Le corps REST. Les bits d'effet sont lus par l'appelant à l'instant de
    /// la composition (`wireEffectFlags`) : l'état composeur est mutable.
    public func wireRequest(
        content: String?,
        isEncrypted: Bool,
        encryptionMode: String?,
        context: SendAttemptContext,
        wireEffectFlags: UInt32?
    ) -> SendMessageRequest {
        var request = SendMessageRequest(
            content: content,
            originalLanguage: context.language,
            replyToId: relation.replyToId,
            storyReplyToId: relation.storyReplyToId,
            forwardedFromId: relation.forwardedFromId,
            forwardedFromConversationId: relation.forwardedFromConversationId,
            attachmentIds: attachments.ids,
            ephemeralDuration: context.intent.ephemeralDurationSeconds,
            isViewOnce: context.intent.isViewOnce ? true : nil,
            maxViewOnceCount: context.intent.maxViewOnceCount,
            isBlurred: context.intent.wireIsBlurred,
            effectFlags: wireEffectFlags,
            isEncrypted: isEncrypted ? true : nil,
            encryptionMode: encryptionMode,
            clientMessageId: context.clientMessageId.rawValue,
            location: location,
            sticker: sticker,
            attachmentReplyTo: relation.attachmentReplyTo
        )
        request.origin = declaredOrigin?.rawValue
        request.bringLink = bringLink
        return request
    }

    /// Le corps REST d'un envoi libsignal (#3707, spec § 4.3). Le texte, la
    /// langue détectée et le lieu ne voyagent QUE dans les enveloppes : ni
    /// `content`, ni `originalLanguage`, ni pièce en clair, ni sticker n'y
    /// figurent ; une pièce chiffrée sur l'appareil n'y rattache que son blob
    /// opaque, son pointeur voyageant dans les enveloppes (#10789). Les
    /// métadonnées que le serveur applique sans lire le contenu (réponse à,
    /// éphémère, vue unique, flou, effets, Bring porté) restent sur le fil.
    /// La story citée y reste aussi, À CÔTÉ de sa forme scellée
    /// (`E2EEContent.storyReplyTo`, #26120) : les lecteurs déjà livrés ne
    /// connaissent que ce champ. Elle le quittera quand tous liront l'autre.
    /// L'origine déclarée n'y figure JAMAIS (D8, #22890) : elle voyage scellée
    /// (`E2EEContent.origin`), comme sur Android. Retirer `suggested` seul du
    /// clair aurait fait de son ABSENCE, à côté de `typed` et `pasted`, le signe
    /// d'une suggestion (audit adversarial du 2026-12-28).
    public func libsignalWireRequest(
        context: SendAttemptContext,
        wireEffectFlags: UInt32?,
        senderDeviceId: UInt32,
        envelopes: [E2EEOutgoingEnvelope],
        unapprovedOwnDevices: [UInt32],
        regimeEpoch: Int? = nil
    ) -> SendMessageRequest {
        var request = SendMessageRequest.libsignal(
            clientMessageId: context.clientMessageId.rawValue,
            replyToId: relation.replyToId,
            storyReplyToId: relation.storyReplyToId,
            attachmentIds: attachments.isFullySealed ? attachments.ids : nil,
            senderDeviceId: senderDeviceId,
            envelopes: envelopes,
            unapprovedOwnDevices: unapprovedOwnDevices,
            regimeEpoch: regimeEpoch
        )
        request.ephemeralDuration = context.intent.ephemeralDurationSeconds
        request.isViewOnce = context.intent.isViewOnce ? true : nil
        request.maxViewOnceCount = context.intent.maxViewOnceCount
        request.isBlurred = context.intent.wireIsBlurred
        request.effectFlags = wireEffectFlags
        request.bringLink = bringLink
        return request
    }

    /// L'item de la file hors ligne : langue d'origine BRUTE (nil possible),
    /// relation complète.
    public func offlineQueueItem(clientMessageId: MessageID, intent: MessageProtectionIntent) -> OfflineQueueItem {
        queueItem(clientMessageId: clientMessageId, language: originalLanguage, intent: intent)
    }

    /// L'item de relance après un échec en ligne : langue RÉSOLUE.
    public func retryQueueItem(context: SendAttemptContext) -> OfflineQueueItem {
        queueItem(clientMessageId: context.clientMessageId, language: context.language, intent: context.intent)
    }

    private func queueItem(
        clientMessageId: MessageID,
        language: String?,
        intent: MessageProtectionIntent
    ) -> OfflineQueueItem {
        var item = OfflineQueueItem(
            conversationId: conversationId.rawValue,
            content: text,
            clientMessageId: clientMessageId.rawValue,
            originalLanguage: language,
            replyToId: relation.replyToId,
            storyReplyToId: relation.storyReplyToId,
            forwardedFromId: relation.forwardedFromId,
            forwardedFromConversationId: relation.forwardedFromConversationId,
            attachmentIds: attachments.ids,
            attachmentKinds: attachmentKinds,
            location: location,
            sticker: sticker,
            attachmentReplyTo: relation.attachmentReplyTo?.attachmentId,
            protection: intent
        )
        item.origin = declaredOrigin?.rawValue
        item.bringLink = bringLink
        return item
    }

    /// Le socket-first ne porte que du texte nu : ni chiffrement, ni pièces, ni
    /// protection, ni effets, ni ancre de pièce citée.
    public func socketFirstEligible(
        connected: Bool,
        isEncrypted: Bool,
        intent: MessageProtectionIntent,
        hasPendingEffects: Bool
    ) -> Bool {
        connected
            && !isEncrypted
            && (attachments.ids?.isEmpty ?? true)
            && socketFallbackEligible(intent: intent, hasPendingEffects: hasPendingEffects)
    }

    /// Le repli socket accepte le chiffrement et les pièces, mais refuse ce que
    /// le canal perdrait en silence : protection, effets, ancre de pièce citée,
    /// transfert.
    public func socketFallbackEligible(intent: MessageProtectionIntent, hasPendingEffects: Bool) -> Bool {
        intent.ephemeralDurationSeconds == nil
            && !intent.ephemeralAfterRead
            && !intent.isViewOnce
            && intent.wireIsBlurred != true
            && !hasPendingEffects
            && relation.attachmentReplyTo == nil
            && relation.forwardedFromId == nil
    }

    /// Un sticker PAR SA RÉFÉRENCE (#23147) est un message `sticker`, comme la passerelle le servira.
    public var optimisticMessageType: MeeshyMessage.MessageType {
        if let referenceType = sticker?.referenceMessageType { return referenceType }
        guard let first = attachments.previews?.first else { return .text }
        switch first.type {
        case .image: return .image
        case .video: return .video
        case .audio: return .audio
        case .file: return .file
        case .location: return .location
        }
    }

    public var attachmentKinds: [String]? {
        attachments.previews?.map { $0.kind.rawValue }
    }
}
