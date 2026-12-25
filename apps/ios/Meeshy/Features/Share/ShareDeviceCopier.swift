import Foundation
import MeeshyE2EE
import MeeshySDK

/// Ce qu'un partage envoie depuis CET appareil (#26305) : du clair déjà ici —
/// le contenu d'un message chiffré ouvert, un message que le serveur lit, un
/// texte, une légende, les fichiers d'une autre app. Chaque pièce y désigne un
/// fichier local.
struct ShareDeviceContent {
    var text = ""
    var language: String?
    var place: SharedPlace?
    var sticker: StickerReference?
    var stickerRevision: String?
    var pieces: [MessageAttachment] = []
    /// Le message copié. Il ne voyage que vers une conversation que le serveur
    /// lit : dans une conversation chiffrée, il dirait au serveur d'où vient un
    /// contenu qu'il ne doit pas connaître.
    var forwardedFromId: String?
    var protection: MessageProtectionIntent = .none
    var bringLink: BringLink?
}

/// **Un message d'un geste, vers une destination, jusqu'à son accusé** (#26305).
/// Une réponse perdue peut cacher un envoi arrivé : l'essai suivant garde le même
/// `clientMessageId`, que la passerelle dédoublonne, et les mêmes pièces scellées.
@MainActor
final class ShareAttempt {
    nonisolated deinit {}

    private(set) var clientMessageId = ClientMessageId.generate()
    var accepted: ShareDeliveryOutcome?
    var pointers: [E2EEAttachmentPointer]?

    /// Un envoi REFUSÉ n'est pas arrivé, et son clair a quitté le coffre : l'essai suivant est neuf.
    func renew() {
        clientMessageId = ClientMessageId.generate()
        pointers = nil
    }
}

/// Pourquoi un message n'a rien donné à copier.
enum ShareDeviceCopyRefusal: Error, Equatable {
    /// Cet appareil n'a pas ouvert tout le contenu demandé.
    case notOpened
    /// Un fichier que le serveur garde en clair n'a pas pu être lu.
    case sourceUnreadable
}

/// **La copie d'un contenu chiffré se fait sur l'appareil** (D7, #9224, #26305).
/// La passerelle ne recopie rien d'une source chiffrée : cet appareil ouvre ce
/// qu'il a déchiffré, et en envoie une NOUVELLE copie sous le régime de la
/// destination. Vers une conversation chiffrée de bout en bout, tout se scelle
/// ici, par la voie du fil (`EndToEndPieceSealing`, `EndToEndSendSealer`) ; si
/// quoi que ce soit échoue, rien ne part, et rien n'est jamais renvoyé en clair.
///
/// Modèle de menace : un serveur qui sert un texte ou une pièce de son choix
/// sous un message chiffré (seul ce que le coffre a authentifié se copie), ou
/// qui sert en clair une conversation vue chiffrée (`servedWithoutEndToEnd`).
@MainActor
struct ShareDeviceCopier {
    var api: APIClientProviding = APIClient.shared
    var endToEnd: any EndToEndMessagingProviding = EndToEndMessagingRuntime.shared
    var vault: any EndToEndAttachmentMaterializing = EndToEndAttachmentVault.shared
    var pieces: @MainActor () -> (any EndToEndPieceSealing)? = { EndToEndPieceSealer.live() }
    var files: any MediaSaveSourceResolving = AttachmentMediaSaveResolver()
    var stickers: any StickerPackManifestProviding = StickerPackRevisionStore.shared
    var ledger: EndToEndRegimeLedger = .shared
    var isOnline: () -> Bool = { NetworkMonitor.shared.isOnline }
    var currentUserId: () -> String = { AuthManager.shared.currentUser?.id ?? "" }
    // Défaut de COMPOSITION (langue du nouveau message, repli « fr ») — pas une lecture (#26305).
    var preferredLanguages: () -> [String] = { AuthManager.shared.currentUser?.preferredContentLanguages ?? [] }

    // MARK: - Ce qui sort d'un message

    /// Le contenu du message, ou de la seule pièce `pieceId` — qui part sans le
    /// texte de son message, comme un transfert ordinaire.
    func content(of message: Message, piece pieceId: String?) async -> Result<ShareDeviceContent, ShareDeviceCopyRefusal> {
        let chosen = message.attachments.filter { $0.type != .location && (pieceId == nil || $0.id == pieceId) }
        guard pieceId == nil || !chosen.isEmpty else { return .failure(.notOpened) }
        return message.isSealedFromServer
            ? await opened(message, chosen: chosen, wholeMessage: pieceId == nil)
            : await readable(message, chosen: chosen, wholeMessage: pieceId == nil)
    }

    private func opened(_ message: Message, chosen: [MessageAttachment], wholeMessage: Bool) async -> Result<ShareDeviceContent, ShareDeviceCopyRefusal> {
        guard message.isCopyableFromDevice, !EndToEndAttachmentOverlay.isSpent(message) else { return .failure(.notOpened) }
        var content = ShareDeviceContent(language: message.originalLanguage, pieces: chosen, forwardedFromId: message.id)
        if wholeMessage {
            content.text = message.content
            content.place = message.location
            content.sticker = message.sticker?.ref
        }
        guard !chosen.isEmpty || content.sticker != nil else { return .success(content) }
        let entries = await endToEnd.plaintexts(for: [message.id, message.clientMessageId].compactMap { $0 }, as: currentUserId())
        guard case .readable(let kept, _)? = EndToEndThreadPlaintexts.entry(for: message, in: entries) else { return .failure(.notOpened) }
        content.stickerRevision = content.sticker == nil ? nil : kept.stickerRevision
        let addresses = Dictionary(chosen.map { ($0.id, $0.fileUrl) }, uniquingKeysWith: { first, _ in first })
        let pointers = (kept.attachments ?? []).filter { pointer in
            pointer.isReadable && addresses[pointer.id] == vault.paths.file(for: pointer).absoluteString
        }
        guard pointers.count == chosen.count else { return .failure(.notOpened) }
        if !pointers.isEmpty { _ = await vault.materialize(pointers) }
        guard chosen.allSatisfy(Self.isOnDisk) else { return .failure(.notOpened) }
        return .success(content)
    }

    private func readable(_ message: Message, chosen: [MessageAttachment], wholeMessage: Bool) async -> Result<ShareDeviceContent, ShareDeviceCopyRefusal> {
        var local: [MessageAttachment] = []
        for piece in chosen {
            guard LocalMediaReadCage.admits(piece.fileUrl) else {
                Self.release(local)
                return .failure(.sourceUnreadable)
            }
            let request = MediaSaveRequest(
                kind: piece.kind, origin: .transmitted, remoteURLString: piece.fileUrl,
                suggestedFileName: piece.originalName.isEmpty ? nil : piece.originalName,
                attachmentId: piece.id, mimeType: piece.mimeType
            )
            guard let file = try? await files.resolveLocalFile(for: request) else {
                Self.release(local)
                return .failure(.sourceUnreadable)
            }
            var copy = piece.relocatingLocalFile(to: file)
            copy.thumbnailUrl = nil
            local.append(copy)
        }
        var content = ShareDeviceContent(language: message.originalLanguage, pieces: local, forwardedFromId: message.id)
        guard wholeMessage else { return .success(content) }
        content.text = message.content
        content.place = message.location
        guard let reference = ForwardCopy.reference(of: message, pieces: nil) else { return .success(content) }
        guard let sealed = await StickerSendRoute.seal(reference, manifests: stickers, prism: preferredLanguages()) else {
            return .failure(.sourceUnreadable)
        }
        content.text = sealed.fallbackText
        content.sticker = sealed.claim.ref
        content.stickerRevision = sealed.claim.revision
        return .success(content)
    }

    /// Les temporaires que la lecture d'une pièce a posés ne survivent pas à l'envoi.
    static func release(_ pieces: [MessageAttachment]) {
        pieces.compactMap { URL(string: $0.fileUrl) }.forEach(AttachmentMediaSaveResolver.discardOwnedTemporary)
    }

    private static func isOnDisk(_ piece: MessageAttachment) -> Bool {
        guard let file = URL(string: piece.fileUrl), file.isFileURL else { return false }
        return FileManager.default.fileExists(atPath: file.path)
    }

    // MARK: - Vers une conversation chiffrée de bout en bout

    /// Scelle et envoie. Ce qui interdit l'envoi (groupe, pair inconnu, hors
    /// ligne) se juge AVANT de chiffrer une pièce : aucun blob ne part pour rien.
    func seal(_ content: ShareDeviceContent, to conversationId: String, peerUserId: String?, isDirect: Bool, attempt: ShareAttempt) async -> ShareDeliveryOutcome {
        defer { Self.release(content.pieces) }
        let sealer = sealer(for: conversationId, peerUserId: peerUserId, isDirect: isDirect)
        if let refusal = sealer.recipientRefusal ?? (isOnline() ? nil : .outboxUnsealable) {
            return .failed(reason: refusal.userMessage)
        }
        if attempt.pointers == nil { attempt.pointers = await sealedPieces(content.pieces, in: conversationId) }
        guard let pointers = attempt.pointers else {
            return .failed(reason: EndToEndSendRefusal.pieceUploadFailed.userMessage)
        }
        let outgoing = outgoing(content, to: conversationId, pointers: pointers)
        if let refusal = sealer.sealRefusal(for: outgoing) {
            await vault.discard(pointers)
            attempt.renew()
            return .failed(reason: refusal.userMessage)
        }
        return await deliver(outgoing, by: sealer, language: content.language, attempt: attempt)
    }

    private func sealer(for conversationId: String, peerUserId: String?, isDirect: Bool) -> EndToEndSendSealer {
        EndToEndSendSealer(
            conversationId: conversationId, encryptionModes: [E2EEWire.mode], isDirect: isDirect,
            peerUserId: peerUserId, senderUserId: currentUserId(), endToEnd: endToEnd,
            regimeEpoch: ledger.epoch(for: conversationId),
            servedWithoutEndToEnd: ledger.servedInClear(conversationId)
        )
    }

    private func sealedPieces(_ attachments: [MessageAttachment], in conversationId: String) async -> [E2EEAttachmentPointer]? {
        guard !attachments.isEmpty else { return [] }
        var carrier = Message(conversationId: conversationId, senderId: currentUserId(), content: "")
        carrier.attachments = attachments
        let sources = EndToEndPieceSources.make(replaying: carrier, transcriptions: [:], keepsAudioType: true)
        guard sources.count == attachments.count, let sealing = pieces() else { return nil }
        return try? await sealing.seal(sources)
    }

    private func outgoing(_ content: ShareDeviceContent, to conversationId: String, pointers: [E2EEAttachmentPointer]) -> OutgoingMessage {
        OutgoingMessage(
            conversationId: ConversationID(conversationId), content: content.text, relation: .none,
            attachments: pointers.isEmpty ? .none
                : OutgoingAttachments(ids: pointers.flatMap(\.blobIds), previews: nil, sealed: pointers),
            protection: content.protection, originalLanguage: content.language, location: content.place,
            sticker: content.sticker.map(MessageSticker.byReference), stickerRevision: content.stickerRevision,
            bringLink: content.bringLink
        )
    }

    private func deliver(_ outgoing: OutgoingMessage, by sealer: EndToEndSendSealer, language: String?, attempt: ShareAttempt) async -> ShareDeliveryOutcome {
        let protection = outgoing.protection ?? .none
        let context = SendAttemptContext(
            clientMessageId: MessageID(attempt.clientMessageId), startedAt: Date(), intent: protection,
            language: language ?? ConversationViewModel.composeLanguage(for: outgoing.text, preferred: preferredLanguages()),
            reusesExistingRow: false
        )
        let conversationId = outgoing.conversationId.rawValue
        let flags = protection.wireEffectFlags
        let delivery = await sealer.deliver(outgoing, context: context, wireEffectFlags: flags.isEmpty ? nil : flags.rawValue) { [api] payload in
            let response: APIResponse<SendMessageResponseData> = try await api.post(
                ConversationsEndpoint.byIdMessages(id: conversationId), body: payload.request
            )
            return SentMessageReceipt(
                clientMessageId: context.clientMessageId,
                delivery: .acknowledged(serverId: MessageID(response.data.id), at: response.data.createdAt, via: .rest)
            )
        }
        switch delivery {
        case .delivered: return .sent(conversationId: conversationId)
        case .refused(let refusal):
            _ = await endToEnd.erase([context.clientMessageId.rawValue], as: currentUserId())
            await vault.discard(outgoing.attachments.sealed ?? [])
            attempt.renew()
            return .failed(reason: refusal.userMessage)
        // Une réponse perdue peut cacher un envoi arrivé : son clair reste au coffre, l'écho le relira.
        case .transportFailed: return .failed(reason: EndToEndSendRefusal.sessionUnavailable.userMessage)
        }
    }
}
