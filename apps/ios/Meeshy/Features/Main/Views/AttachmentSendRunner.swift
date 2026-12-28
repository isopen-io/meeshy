import UIKit
import Combine
import os
import MeeshySDK
import MeeshyUI

protocol AttachmentGroupQueueing {
    func enqueueOffline(_ send: OutgoingMediaGroup, mediaFiles: [String: URL]) async -> Bool
    func requeueAfterOnlineFailure(_ send: OutgoingMediaGroup, mediaFiles: [String: URL]) async -> Bool
}

extension AttachmentGroupOutbox: AttachmentGroupQueueing {}

protocol AttachmentSendFeedbackGiving {
    func sendSucceeded()
    func sendFailed()
    func showError(_ message: String)
}

struct LiveAttachmentSendFeedback: AttachmentSendFeedbackGiving {
    func sendSucceeded() { HapticFeedback.success() }
    func sendFailed() { HapticFeedback.error() }
    func showError(_ message: String) { FeedbackToastManager.shared.showError(message) }
}

struct AttachmentUploadSession {
    let uploader: any MediaGroupUploading
    let progress: AnyPublisher<UploadQueueProgress, Never>

    /// `nil` sans origine serveur ou sans identifiant de requête. Une pièce jointe de MESSAGE
    /// ne demande pas de compte : un invité de lien partagé a le droit d'en envoyer.
    static func live(thumbnails: [String: UIImage], protection: MessageProtectionIntent) -> AttachmentUploadSession? {
        guard let baseURL = URL(string: MeeshyConfig.shared.serverOrigin),
              let credential = APIClient.shared.requestCredential else { return nil }
        let manager = TusUploadManager(baseURL: baseURL)
        return AttachmentUploadSession(
            uploader: TusMediaGroupUploader(
                uploader: manager, credential: credential, thumbnails: thumbnails,
                keepsLocalCopies: MediaCopyRetention.keepsCopy(sentUnder: protection)
            ),
            progress: manager.progressPublisher
        )
    }
}

struct AttachmentSendCallbacks {
    let restorePlace: @MainActor (SharedPlace?, Bool) -> Void
    /// Les octets téléversés d'UNE bulle, par son tempId (#14702, #16275).
    let setProgress: @MainActor (_ tempId: String, _ sent: Int64, _ total: Int64) -> Void
    let abortUpload: @MainActor () -> Void
    /// Les octets d'UNE pièce d'une bulle, sous la clé de son fichier local (#25138).
    var setPieceProgress: @MainActor (_ tempId: String, _ piece: String, _ sent: Int64, _ total: Int64) -> Void = { _, _, _, _ in }
    /// Offre le chemin d'annulation d'une bulle qui monte, puis le retire (`nil`).
    var offerCancel: @MainActor (_ tempId: String, _ cancel: (@MainActor () -> Void)?) -> Void = { _, _ in }
    var linkOrigins: @MainActor (_ serverIdsByLocalId: [String: String]) -> Void = { _ in }
    /// Un groupe en échec que la file durable ne tient pas, seul dans son lot : « Réessayer » le renverra (#26581).
    var keepForRetry: @MainActor (AttachmentSendBatch) -> Void = { _ in }
}

extension AttachmentSendCallbacks {
    /// Les rappels d'un envoi dont la progression, l'annulation et les origines de galerie vont au magasin partagé.
    static func reporting(
        to progress: MessageUploadProgressStore,
        unsent: UnsentPieces,
        libraryAssetLinks: [String: String],
        restorePlace: @escaping @MainActor (SharedPlace?, Bool) -> Void,
        abortUpload: @escaping @MainActor () -> Void
    ) -> AttachmentSendCallbacks {
        AttachmentSendCallbacks(
            restorePlace: restorePlace,
            setProgress: { tempId, sent, total in progress.report(sent: sent, total: total, for: tempId) },
            abortUpload: abortUpload,
            setPieceProgress: { tempId, piece, sent, total in
                progress.report(piece: piece, sent: sent, total: total, for: tempId)
            },
            offerCancel: { tempId, cancel in progress.offerCancel(for: tempId, cancel) },
            linkOrigins: { serverIds in
                SentMediaOriginLedger.shared.link(
                    GallerySaveLaw.originLinks(serverIdsByLocalId: serverIds, libraryAssetLinks: libraryAssetLinks)
                )
            },
            keepForRetry: { unsent.hold($0) }
        )
    }
}

@MainActor
protocol AttachmentSendRunning {
    func run(_ batch: AttachmentSendBatch) async
}

@MainActor
final class AttachmentSendRunner: AttachmentSendRunning {
    nonisolated deinit {}

    private static let failureToast = "Échec de l'envoi de la pièce jointe"
    private static let audioRetention: Duration = .seconds(10)

    let host: any AttachmentSendHosting
    private let callbacks: AttachmentSendCallbacks
    let network: any NetworkMonitorProviding
    private let uploadSession: @MainActor (AttachmentSendBatch) -> AttachmentUploadSession?
    private let outboxFor: @MainActor (AttachmentSendBatch, String) -> any AttachmentGroupQueueing
    let transcriber: any VoiceNoteLocalTranscribing
    let feedback: any AttachmentSendFeedbackGiving
    private let localFilePoll: Duration
    private let localFileCeiling: Duration
    /// Les bulles dont l'auteur a annulé l'envoi en touchant l'anneau d'une pièce (#25138).
    private var withdrawn: Set<String> = []
    private var uploads: [String: Task<UploadedMediaGroup, any Error>] = [:]
    private var promotions: [String: [String: String]] = [:]
    /// Les groupes remis à « Réessayer » : leurs fichiers attendent tant que la bulle les montre (#26581).
    private var unsent: Set<String> = []
    private var refusalToast: String?
    /// L'envoi refusé a déjà dit pourquoi (« réessaie dans 30 s ») : le message d'échec général ne le recouvre pas.
    private var reasonWasSaid = false
    /// Le chiffrement sur l'appareil des pièces d'une conversation chiffrée de
    /// bout en bout (#10789) ; `nil` sans session.
    let endToEndPieces: @MainActor () -> (any EndToEndPieceSealing)?

    init(
        host: any AttachmentSendHosting,
        callbacks: AttachmentSendCallbacks,
        network: any NetworkMonitorProviding = NetworkMonitor.shared,
        uploadSession: @escaping @MainActor (AttachmentSendBatch) -> AttachmentUploadSession? = { batch in
            AttachmentUploadSession.live(thumbnails: batch.thumbnails, protection: batch.protection)
        },
        outbox: @escaping @MainActor (AttachmentSendBatch, String) -> any AttachmentGroupQueueing = { batch, conversationId in
            AttachmentGroupOutbox(
                conversationId: conversationId, originalLanguage: batch.language,
                replyToId: batch.replyToId, protection: batch.protection
            )
        },
        transcriber: any VoiceNoteLocalTranscribing = VoiceNoteLocalTranscriber.shared,
        feedback: any AttachmentSendFeedbackGiving = LiveAttachmentSendFeedback(),
        localFilePoll: Duration = .seconds(5),
        localFileCeiling: Duration = .seconds(1800),
        endToEndPieces: @escaping @MainActor () -> (any EndToEndPieceSealing)? = { EndToEndPieceSealer.live() }
    ) {
        self.localFilePoll = localFilePoll
        self.localFileCeiling = localFileCeiling
        self.host = host
        self.callbacks = callbacks
        self.network = network
        self.uploadSession = uploadSession
        self.outboxFor = outbox
        self.transcriber = transcriber
        self.feedback = feedback
        self.endToEndPieces = endToEndPieces
    }

    func run(_ batch: AttachmentSendBatch) async {
        // #10789 — en E2EE, chaque pièce part chiffrée sur l'appareil, et seulement ainsi.
        if host.endToEndSealsPieces {
            await runSealed(batch)
            return
        }
        if await EndToEndPieceGuard.refuses(batch.mediaGroupSends.map(\.tempId), on: host, toast: { feedback.showError($0) }) {
            _ = await sendTrailing(batch)
            cleanUp(batch)
            return
        }
        guard let firstSession = uploadSession(batch) else {
            await abortWithoutCredential(batch)
            return
        }
        let outbox = outboxFor(batch, host.conversationId)
        var anySuccess = false
        batch.mediaGroupSends.forEach { offerCancel(of: $0.tempId) }
        for (index, send) in batch.mediaGroupSends.enumerated() {
            let ownSession = index == 0 ? firstSession : uploadSession(batch)
            let progress = ownSession.map { observeProgress(of: $0, for: send.tempId) }
            if await sendGroup(send, in: batch, session: ownSession ?? firstSession, outbox: outbox) { anySuccess = true }
            progress?.cancel()
            callbacks.offerCancel(send.tempId, nil)
        }
        if await sendTrailing(batch) { anySuccess = true }
        finish(batch, anySuccess: anySuccess)
    }

    private func abortWithoutCredential(_ batch: AttachmentSendBatch) async {
        callbacks.abortUpload()
        for send in batch.mediaGroupSends { _ = await failUnqueued(send, in: batch, reason: Self.failureToast) }
        cleanUp(batch)
        feedback.showError(Self.failureToast)
        callbacks.restorePlace(batch.place, false)
    }

    /// Une session par bulle : son flux ne compte que les octets de CE groupe, et la bulle
    /// ne lit jamais la progression d'une autre (#14702).
    private func observeProgress(of session: AttachmentUploadSession, for tempId: String) -> AnyCancellable {
        let setProgress = callbacks.setProgress
        let setPieceProgress = callbacks.setPieceProgress
        return session.progress
            .receive(on: DispatchQueue.main)
            .sink { progress in
                setProgress(tempId, progress.uploadedBytes, progress.totalBytes)
                PieceUploadTick.pieces(in: progress.files).forEach {
                    setPieceProgress(tempId, $0.key, $0.sent, $0.total)
                }
            }
    }

    // MARK: - Annulation (#25138)

    /// Toucher l'anneau d'une pièce annule l'envoi de SA bulle : tant que le message n'est
    /// pas remis au serveur, la bulle peut encore devenir « non envoyé ».
    private func offerCancel(of tempId: String) {
        callbacks.offerCancel(tempId) { [weak self] in self?.withdraw(tempId) }
    }

    private func withdraw(_ tempId: String) {
        guard withdrawn.insert(tempId).inserted else { return }
        callbacks.offerCancel(tempId, nil)
        uploads[tempId]?.cancel()
    }

    /// La bulle annulée rejoint l'état des envois échoués — « non envoyé », réessai possible —
    /// sans passer par la file durable, qui la renverrait toute seule.
    private func settleWithdrawn(_ send: OutgoingMediaGroup, in batch: AttachmentSendBatch) async -> Bool {
        await failUnqueued(send, in: batch, reason: PieceTransferCopy.sendCancelled)
    }

    /// Aucune ligne de la file durable ne tient ce groupe : « Réessayer » le renverra, et ses fichiers l'attendent.
    private func hold(_ send: OutgoingMediaGroup, in batch: AttachmentSendBatch) {
        unsent.insert(send.tempId)
        callbacks.keepForRetry(batch.alone(send))
    }

    /// Un échec sans ligne dans la file durable : le groupe se garde AVANT que la bulle ne propose de le renvoyer.
    private func failUnqueued(_ send: OutgoingMediaGroup, in batch: AttachmentSendBatch, reason: String) async -> Bool {
        hold(send, in: batch)
        await host.markOptimisticMediaFailed(tempId: send.tempId, reason: reason)
        return false
    }

    /// Le téléversement d'un groupe, tenu par une tâche que l'annulation peut atteindre. Passé
    /// ce point, le message part : l'annulation n'est plus offerte.
    private func cancellableUpload(
        _ send: OutgoingMediaGroup,
        in batch: AttachmentSendBatch,
        session: AttachmentUploadSession
    ) async throws -> UploadedMediaGroup {
        let tempId = send.tempId
        let upload = Task { try await self.uploadGroup(send, in: batch, session: session) }
        uploads[tempId] = upload
        defer { uploads[tempId] = nil }
        let uploaded = try await withTaskCancellationHandler {
            try await upload.value
        } onCancel: {
            upload.cancel()
        }
        guard !withdrawn.contains(tempId) else { throw CancellationError() }
        callbacks.offerCancel(tempId, nil)
        return uploaded
    }

    private func wasOnlyWithdrawn(_ batch: AttachmentSendBatch) -> Bool {
        batch.textGroup == nil && batch.place == nil
            && !batch.mediaGroupSends.isEmpty
            && batch.mediaGroupSends.allSatisfy { withdrawn.contains($0.tempId) }
    }

    // MARK: - Envoi d'un groupe

    private func sendGroup(
        _ send: OutgoingMediaGroup,
        in batch: AttachmentSendBatch,
        session: AttachmentUploadSession,
        outbox: any AttachmentGroupQueueing
    ) async -> Bool {
        if withdrawn.contains(send.tempId) { return await settleWithdrawn(send, in: batch) }
        if !network.isOnline {
            guard !send.carriesKernelPiece else { return await keepKernelPiece(send, in: batch, reason: KernelPieceCopy.onlineOnly) }
            if await outbox.enqueueOffline(send, mediaFiles: batch.mediaFiles) { return true }
            return await failUnqueued(send, in: batch, reason: Self.failureToast)
        }
        do {
            let uploaded = try await cancellableUpload(send, in: batch, session: session)
            linkOrigins(of: send.tempId, uploaded: uploaded)
            let sent = await host.send(OutgoingMessage(
                conversationId: ConversationID(host.conversationId),
                content: send.group.messageContent,
                relation: send.group.carriesReply ? batch.relation : .none,
                attachments: OutgoingAttachments(
                    ids: uploaded.ids.isEmpty ? nil : uploaded.ids,
                    previews: uploaded.attachments.isEmpty ? nil : uploaded.attachments
                ),
                protection: batch.protection,
                originalLanguage: batch.language,
                reusedClientMessageId: MessageID(send.tempId),
                origin: batch.textOrigin
            ))
            if case .failure(let refusal) = sent {
                if refusal.leavesPiecesUnqueued { hold(send, in: batch) }
                if refusal.saysItsReason { reasonWasSaid = true }
            }
            return sent.isAccepted
        } catch {
            if withdrawn.contains(send.tempId) { return await settleWithdrawn(send, in: batch) }
            return await handleGroupFailure(error, send: send, in: batch, outbox: outbox)
        }
    }

    private func uploadGroup(
        _ send: OutgoingMediaGroup,
        in batch: AttachmentSendBatch,
        session: AttachmentUploadSession
    ) async throws -> UploadedMediaGroup {
        let transcriptions = await awaitedTranscriptions(for: send)
        let items = MediaGroupUploadItem.items(
            for: send, mediaFiles: batch.mediaFiles, thumbnails: batch.thumbnails, transcriptions: transcriptions
        )
        let host = self.host
        let transcriber = self.transcriber
        var promoted: [String: String] = [:]
        let uploaded = try await session.uploader.upload(send, items: items, currentUserId: batch.currentUserId) { localId, serverId in
            promoted[localId] = serverId
            guard let transcription = transcriptions[localId] else { return }
            host.messageTranscriptionsByAttachment[serverId] = transcription.rekeyed(attachmentId: serverId)
            transcriber.discard(attachmentId: localId)
        }
        promotions[send.tempId] = promoted
        return uploaded
    }

    private func linkOrigins(of tempId: String, uploaded: UploadedMediaGroup) {
        let sent = Set(uploaded.ids)
        let serverIdsByLocalId = (promotions.removeValue(forKey: tempId) ?? [:]).filter { sent.contains($0.value) }
        guard !serverIdsByLocalId.isEmpty else { return }
        callbacks.linkOrigins(serverIdsByLocalId)
    }

    /// Attente bornée par le budget d'ENVOI, jamais par le plafond du moteur : au-delà, le
    /// fichier part sans texte et Whisper reprend côté serveur.
    func awaitedTranscriptions(for send: OutgoingMediaGroup) async -> [String: MessageTranscription] {
        guard send.group.kind == .audio else { return [:] }
        let awaited = await transcriber.awaitTranscriptions(
            for: send.group.attachments.map(\.id),
            within: VoiceNoteLocalTranscriber.sendWaitBudget
        )
        LocalTranscriptionPlacement.place(awaited, tempId: send.tempId, on: host)
        return Dictionary(awaited.map { ($0.attachmentId, $0) }, uniquingKeysWith: { first, _ in first })
    }

    /// Un échec en ligne rejoint l'outbox durable ; le refus d'une pièce d'INVITÉ est définitif
    /// et la bulle dit pourquoi. `recordSendFailure` passe AVANT toute autre issue.
    private func handleGroupFailure(
        _ error: any Error,
        send: OutgoingMediaGroup,
        in batch: AttachmentSendBatch,
        outbox: any AttachmentGroupQueueing
    ) async -> Bool {
        Logger.messages.error("Group upload failed (\(String(describing: send.group.kind))): \(error.localizedDescription)")
        await host.recordSendFailure(tempId: send.tempId, error: error)
        if let refusal = error as? GuestAttachmentRefusal {
            return await failUnqueued(
                send, in: batch, reason: GuestAttachmentCopy.serverRefusal(refusal, kinds: batch.guestAllowedKinds)
            )
        }
        if send.carriesKernelPiece {
            return await keepKernelPiece(send, in: batch, reason: KernelPieceCopy.unsentReason(error, isOnline: network.isOnline))
        }
        if await outbox.requeueAfterOnlineFailure(send, mediaFiles: batch.mediaFiles) {
            Logger.messages.info("Group upload failed online — requeued to durable outbox \(send.tempId)")
            return true
        }
        return await failUnqueued(
            send, in: batch,
            reason: OutgoingAttachmentRules.uploadFailureReason(error: error, attachmentCount: send.group.attachments.count)
        )
    }

    /// Une pièce du Kernel ne s'écrit jamais dans l'outbox durable (#22449) : sa bulle échoue en disant
    /// ce qui l'a arrêtée, et « Réessayer » la renvoie tant que le fil la tient (#26581).
    private func keepKernelPiece(_ send: OutgoingMediaGroup, in batch: AttachmentSendBatch, reason: String?) async -> Bool {
        if let reason { refusalToast = reason }
        return await failUnqueued(send, in: batch, reason: reason ?? Self.failureToast)
    }

    /// Le texte part EN DERNIER, sur la bulle posée au tap ; sans texte, un lieu part seul.
    func sendTrailing(_ batch: AttachmentSendBatch) async -> Bool {
        guard batch.textGroup != nil || batch.place != nil else { return false }
        let carriesReply = batch.textGroup?.carriesReply == true
        let ok = await host.send(OutgoingMessage(
            conversationId: ConversationID(host.conversationId),
            content: batch.textGroup?.text ?? "",
            relation: carriesReply ? batch.relation : .none,
            attachments: .none,
            protection: batch.protection,
            originalLanguage: batch.language,
            reusedClientMessageId: batch.textTempId.map { MessageID($0) },
            location: batch.place,
            origin: batch.textOrigin
        )).isAccepted
        callbacks.restorePlace(batch.place, ok)
        return ok
    }

    /// Les vocaux gardent leur fichier un moment : la ligne optimiste porte l'URL `file://`
    /// jusqu'à l'écho socket, et le tap de lecture lit le disque dans cette fenêtre.
    private func finish(_ batch: AttachmentSendBatch, anySuccess: Bool) {
        cleanUp(batch)
        if anySuccess {
            feedback.sendSucceeded()
            return
        }
        guard !wasOnlyWithdrawn(batch) else { return }
        feedback.sendFailed()
        if let toast = refusalToast ?? (reasonWasSaid ? nil : Self.failureToast) { feedback.showError(toast) }
    }

    func cleanUp(_ batch: AttachmentSendBatch) {
        let urls = batch.cleanupURLs(unsent: unsent)
        if !urls.visual.isEmpty { removeOnceRowsLeaveLocal(urls.visual, tempIds: batch.mediaGroupSends.map(\.tempId)) }
        if !urls.audio.isEmpty { removeAfterRetention(urls.audio) }
    }

    /// La ligne optimiste d'une photo ou d'une vidéo pointe `file://` jusqu'à l'écho serveur : le
    /// fichier reste tant qu'une ligne du lot le pointe (ou jusqu'au plafond, pour un envoi resté hors ligne).
    private func removeOnceRowsLeaveLocal(_ urls: [URL], tempIds: [String]) {
        let poll = localFilePoll
        let ceiling = localFileCeiling
        Task { @MainActor [weak host = self.host] in
            var waited: Duration = .zero
            while waited < ceiling, let host, tempIds.contains(where: { host.optimisticRowPointsToLocalFile(tempId: $0) }) {
                guard await cancellableSleep(for: poll) else { break }
                waited += poll
            }
            for url in urls { try? FileManager.default.removeItem(at: url) }
        }
    }

    func removeAfterRetention(_ urls: [URL]) {
        Task {
            _ = await cancellableSleep(for: AttachmentSendRunner.audioRetention)
            for url in urls { try? FileManager.default.removeItem(at: url) }
        }
    }
}

nonisolated extension SendFailure {
    /// Refusé alors que ses pièces étaient déjà téléversées, sans ligne durable pour les renvoyer (#26581). La bulle dit déjà
    /// pourquoi. Un message retiré du fil ou repris par la file n'a rien à garder.
    var leavesPiecesUnqueued: Bool {
        switch self {
        case .queuedForRetry, .writeRestricted, .stickerReferenceRefused:
            false
        case .ineligible, .offlineEnqueueFailed, .slowMode, .recipientBlocked, .retryEnqueueFailed, .endToEndUnsealed, .attachmentRightRefused:
            true
        }
    }

    /// `SendFailureRecovery` a montré le motif au moment du refus.
    var saysItsReason: Bool {
        switch self {
        case .slowMode, .recipientBlocked, .endToEndUnsealed, .attachmentRightRefused, .stickerReferenceRefused:
            true
        case .ineligible, .offlineEnqueueFailed, .writeRestricted, .queuedForRetry, .retryEnqueueFailed:
            false
        }
    }
}
