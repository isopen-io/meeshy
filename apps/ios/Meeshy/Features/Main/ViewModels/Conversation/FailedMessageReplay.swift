import Foundation
import MeeshyE2EE
import MeeshySDK

/// Ce que le renvoi d'un message en échec rejoue : son contenu, sa langue
/// d'ORIGINE (le Prisme ne se réécrit pas à chaque retry), sa relation —
/// réponse ou transfert — et son lieu. Un message scellé se rejoue depuis le
/// clair du COFFRE (`sealed`), jamais depuis la ligne affichée : un sticker
/// scellé (#23431) y garde sa référence et l'empreinte de son manifeste, et
/// repart scellé, jamais en texte annoté ; la story à laquelle il répond (#26120)
/// se relit de même, dans le chiffré.
enum FailedMessageReplay {

    /// Un renvoi de PIÈCES scellées : la légende du coffre, les pointeurs du
    /// scellement et la protection de la bulle — jamais celle que le composeur
    /// arme au moment du renvoi (une vue unique repart vue unique).
    static func outgoing(replaying base: OutgoingMessage, of failed: Message, pointers: [E2EEAttachmentPointer]) -> OutgoingMessage {
        OutgoingMessage(
            conversationId: base.conversationId, content: base.content, relation: base.relation,
            attachments: OutgoingAttachments(ids: pointers.flatMap(\.blobIds), previews: nil, sealed: pointers),
            protection: protection(of: failed), originalLanguage: base.originalLanguage,
            reusedClientMessageId: base.reusedClientMessageId, location: base.location
        )
    }

    private static func protection(of failed: Message) -> MessageProtectionIntent {
        let flags = failed.effects.flags
        return MessageProtectionIntent(
            ephemeralDurationSeconds: failed.effects.ephemeralDuration,
            ephemeralAfterRead: flags.contains(.ephemeralAfterRead),
            isBlurred: flags.contains(.blurred), isViewOnce: flags.contains(.viewOnce),
            maxViewOnceCount: failed.maxViewOnceCount
        )
    }

    static func outgoing(of failed: Message, conversationId: String, sealed: E2EEContent? = nil) -> OutgoingMessage {
        OutgoingMessage(
            conversationId: ConversationID(conversationId),
            content: sealed.map { $0.text ?? "" } ?? failed.content,
            relation: .legacy(
                replyToId: failed.replyToId,
                storyReplyToId: sealed?.storyReplyTo,
                storyReference: nil,
                forwardedFromId: failed.forwardedFromId,
                forwardedFromConversationId: failed.forwardedFromConversationId,
                attachmentReplyTo: nil
            ),
            attachments: .none,
            originalLanguage: failed.originalLanguage,
            reusedClientMessageId: MessageID(failed.id),
            location: sealed?.location?.place ?? failed.location,
            sticker: sealed?.sticker.map(MessageSticker.byReference),
            stickerRevision: sealed?.stickerRevision
        )
    }
}

/// **Les pièces d'un envoi chiffré, côté expéditeur** (#10789) : la ligne passe
/// des fichiers locaux aux blobs opaques dès le scellement, et « Réessayer »
/// renvoie vraiment.
@MainActor
struct EndToEndPieceReplay {
    let thread: ConversationViewModel

    /// Une fois les pièces scellées et leurs pointeurs au coffre, la ligne ne
    /// porte plus que les blobs opaques : la bulle lit le coffre, avant même
    /// l'accusé, et la base n'a plus ni nom ni adresse du clair.
    func settle(_ outgoing: OutgoingMessage, context: SendAttemptContext) async {
        guard thread.endToEndSealer.requiresSeal, let pointers = outgoing.attachments.sealed, !pointers.isEmpty else { return }
        let localId = context.clientMessageId.rawValue
        let pieces = EndToEndAttachmentOverlay.rowPieces(
            for: pointers, messageId: localId, uploadedBy: thread.currentUserId, createdAt: context.startedAt
        )
        let persistence = thread.messagePersistence
        await bestEffort("send.sealedPieces", category: .messages) {
            try await persistence.updateAttachmentsJson(localId: localId, attachmentsJson: JSONEncoder().encode(pieces))
        }
    }

    /// Le renvoi d'une bulle de pièces en échec, sous le même identifiant client :
    /// ses blobs déjà téléversés d'abord — si la première tentative était arrivée,
    /// la passerelle la reconnaît —, sinon ses fichiers, chiffrés de nouveau.
    /// Sans fichier, l'échec demande de joindre la pièce de nouveau.
    func resend(_ failed: Message) async {
        let sealer = thread.endToEndSealer
        if let refusal = sealer.recipientRefusal ?? (thread.networkMonitor.isOnline ? nil : .outboxUnsealable) {
            return await refuse(refusal, failed)
        }
        let base = await sealer.replay(of: failed)
        // Un sticker et une pièce dans le même message ne se scellent pas ensemble.
        guard base.sticker == nil else { return await refuse(.contentUnsealable, failed) }
        let kept = await sealer.keptPointers(of: failed.id)
        await thread.sendCoordinator.markRetrying(localId: failed.id)
        if !kept.isEmpty {
            let result = await thread.send(FailedMessageReplay.outgoing(replaying: base, of: failed, pointers: kept))
            guard case .failure(.endToEndUnsealed(.pieceUploadFailed)) = result else { return }
            await thread.sendCoordinator.markRetrying(localId: failed.id)
        }
        let sources = EndToEndPieceSources.make(replaying: failed, transcriptions: thread.messageTranscriptionsByAttachment)
        guard sources.count == failed.attachments.count, let pieces = thread.startupDependencies.endToEndClear.pieces(),
              let pointers = try? await pieces.seal(sources) else {
            return await refuse(.pieceUploadFailed, failed)
        }
        let result = await thread.send(FailedMessageReplay.outgoing(replaying: base, of: failed, pointers: pointers))
        guard result.isAccepted else { return }
        thread.startupDependencies.endToEndClear.pendingPieces.release(of: failed.attachments)
    }

    private func refuse(_ refusal: EndToEndSendRefusal, _ failed: Message) async {
        _ = await thread.endToEndSealer.refuse(refusal, localId: failed.id, coordinator: thread.sendCoordinator)
    }
}
