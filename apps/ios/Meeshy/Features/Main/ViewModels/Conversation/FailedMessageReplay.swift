import Foundation
import MeeshyE2EE
import MeeshySDK
import os

/// Ce que le renvoi d'un message en échec rejoue : son contenu, sa langue
/// d'ORIGINE (le Prisme ne se réécrit pas à chaque retry), sa relation —
/// réponse ou transfert — et son lieu. Un message scellé se rejoue depuis le
/// clair du COFFRE (`sealed`), jamais depuis la ligne affichée : un sticker
/// scellé (#23431) y garde sa référence et l'empreinte de son manifeste, et
/// repart scellé, jamais en texte annoté ; la story à laquelle il répond (#26120)
/// et l'origine déclarée de son texte (D8, #22890) se relisent de même, dans le chiffré.
enum FailedMessageReplay {

    /// Un renvoi de PIÈCES scellées : la légende du coffre, les pointeurs du
    /// scellement et la protection de la bulle — jamais celle que le composeur
    /// arme au moment du renvoi (une vue unique repart vue unique).
    static func outgoing(replaying base: OutgoingMessage, of failed: Message, pointers: [E2EEAttachmentPointer]) -> OutgoingMessage {
        OutgoingMessage(
            conversationId: base.conversationId, content: base.content, relation: base.relation,
            attachments: OutgoingAttachments(ids: pointers.flatMap(\.blobIds), previews: nil, sealed: pointers),
            protection: protection(of: failed), originalLanguage: base.originalLanguage,
            reusedClientMessageId: base.reusedClientMessageId, location: base.location, origin: base.origin
        )
    }

    static func protection(of failed: Message) -> MessageProtectionIntent {
        let flags = failed.effects.flags
        return MessageProtectionIntent(
            ephemeralDurationSeconds: failed.effects.ephemeralDuration,
            ephemeralAfterRead: flags.contains(.ephemeralAfterRead),
            isBlurred: flags.contains(.blurred), isViewOnce: flags.contains(.viewOnce),
            maxViewOnceCount: failed.maxViewOnceCount
        )
    }

    /// Ce que le renvoi relie, seul ou en lot de pièces : la réponse, la story ou le transfert de la bulle.
    static func relation(of failed: Message, storyReplyToId: String?) -> MessageRelation {
        .legacy(
            replyToId: failed.replyToId, storyReplyToId: storyReplyToId, storyReference: nil,
            forwardedFromId: failed.forwardedFromId,
            forwardedFromConversationId: failed.forwardedFromConversationId, attachmentReplyTo: nil
        )
    }

    static func outgoing(of failed: Message, conversationId: String, sealed: E2EEContent? = nil) -> OutgoingMessage {
        OutgoingMessage(
            conversationId: ConversationID(conversationId),
            content: sealed.map { $0.text ?? "" } ?? failed.content,
            relation: relation(of: failed, storyReplyToId: sealed?.storyReplyTo),
            attachments: .none,
            originalLanguage: failed.originalLanguage,
            reusedClientMessageId: MessageID(failed.id),
            location: sealed?.location?.place ?? failed.location,
            sticker: sealed?.sticker.map(MessageSticker.byReference),
            stickerRevision: sealed?.stickerRevision,
            origin: sealed?.origin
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

/// **« Réessayer » sous une bulle de pièces en clair** (#26581). Ce que la file durable ne tient pas (une pièce du Kernel, un
/// envoi annulé ou refusé) repart avec les mêmes fichiers et le même identifiant, tant que le fil les tient. Sinon la file
/// reprend sa ligne, ou la bulle repart des fichiers restés sur l'appareil. Sans eux, il faut choisir la pièce de nouveau.
@MainActor
struct PlainPieceReplay {
    let thread: ConversationViewModel
    var toast: any FeedbackToastSurfacing = FeedbackToastManager.shared
    var runner: @MainActor (ConversationViewModel, AttachmentSendCallbacks) -> any AttachmentSendRunning = {
        AttachmentSendRunner(host: $0, callbacks: $1)
    }

    func resend(_ failed: Message) async {
        switch thread.collaborators.unsentPieces.take(failed.id) {
        case .batch(let batch): await send(batch, as: failed.id)
        case .leaving: return
        case .gone: await rearmQueuedRow(of: failed)
        }
    }

    /// Une mise en file dont la copie a échoué a pu laisser une ligne terminée : le lot part d'ici, elle s'en va d'abord.
    private func send(_ batch: AttachmentSendBatch, as tempId: String) async {
        let collaborators = thread.collaborators
        await thread.offlineQueue.clearSendMessageRow(clientMessageId: tempId)
        await thread.sendCoordinator.markRetrying(localId: tempId)
        collaborators.uploadProgress.begin([tempId])
        await runner(thread, .reporting(
            to: collaborators.uploadProgress, unsent: collaborators.unsentPieces, libraryAssetLinks: [:],
            restorePlace: { _, _ in }, abortUpload: {}
        )).run(batch)
        collaborators.uploadProgress.end([tempId])
        collaborators.unsentPieces.settle(tempId)
    }

    /// Un message média rejoue par l'outbox durable : elle seule retient les vrais ids de pièces déjà téléversées (le
    /// `Message` affiché ne porte que les ids LOCAUX d'avant l'upload). La ligne locale ne passe `.queued` que si la
    /// réinitialisation a réussi — sinon rien ne partira, et la bulle doit rester visiblement en échec.
    ///
    /// Le réveil du flusher appartient à la file qu'on vient de réarmer : une ligne réarmée émet `mutationEnqueued` (#5830),
    /// que l'app écoute dès le lancement. Vider la file d'ici contournerait la file INJECTÉE et viderait la vraie base de
    /// l'app, réseau compris : en test, la relance d'un média restait 3 min sur les lignes d'autres suites (#24199).
    private func rearmQueuedRow(of failed: Message) async {
        do {
            try await thread.offlineQueue.retryByClientMessageId(failed.id)
            await thread.sendCoordinator.markRetrying(localId: failed.id)
        } catch OfflineQueueError.itemInFlight {
            await thread.sendCoordinator.markRetrying(localId: failed.id) // #16749
        } catch OfflineQueueError.itemNotFound where failed.attachments.contains(where: { $0.fileUrl.hasPrefix("file://") }) {
            guard let batch = AttachmentSendBatch.replaying(failed, currentUserId: thread.currentUserId) else { return await sayLost(failed) }
            guard thread.collaborators.unsentPieces.claim(failed.id) else { return }
            await send(batch, as: failed.id)
        } catch {
            Logger.messages.error("retryMessage outbox reset failed: \(error.localizedDescription)")
        }
    }

    private func sayLost(_ failed: Message) async {
        let id = failed.id
        await thread.sendCoordinator.markFailed(localId: id, reason: KernelPieceCopy.lost)
        toast.showError(KernelPieceCopy.lost) { [weak thread = self.thread] in
            thread?.removeFailedMessage(messageId: id)
        }
    }
}

/// **Les pièces en échec que la file durable ne tient pas** (#26581). Le fil les tient en mémoire, avec l'adresse de leurs
/// fichiers : fermé, il les perd, et ses fichiers s'effacent. Supprimer la bulle les efface tout de suite.
@MainActor
final class UnsentPieces {
    nonisolated deinit {}

    enum Taken {
        case batch(AttachmentSendBatch)
        /// Déjà en train de repartir : un second toucher n'envoie rien de plus.
        case leaving
        case gone
    }

    private var held: [String: AttachmentSendBatch] = [:]
    private var leaving: Set<String> = []

    func hold(_ batch: AttachmentSendBatch) {
        batch.mediaGroupSends.forEach { held[$0.tempId] = batch }
    }

    func take(_ tempId: String) -> Taken {
        guard !leaving.contains(tempId) else { return .leaving }
        guard let batch = held.removeValue(forKey: tempId), batch.stillHasItsFiles else { return .gone }
        leaving.insert(tempId)
        return .batch(batch)
    }

    /// Un envoi que rien ne tenait repart ; `false` : il repart déjà.
    func claim(_ tempId: String) -> Bool { leaving.insert(tempId).inserted }

    func settle(_ tempId: String) { leaving.remove(tempId) }

    func forget(_ tempId: String) {
        guard let batch = held.removeValue(forKey: tempId) else { return }
        batch.mediaFiles.values.forEach { try? FileManager.default.removeItem(at: $0) }
    }
}
