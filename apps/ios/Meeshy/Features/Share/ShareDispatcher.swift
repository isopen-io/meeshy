import Foundation
import MeeshySDK

/// L'envoi réel : le transfert passe par `MessageForwardService` (chemin unique,
/// hors ligne compris) ; un texte, un lien ou une carte par la file durable
/// (`OfflineQueue`) quand le réseau manque.
///
/// **Le chiffrement se décide sur la conversation RENDUE**, jamais sur la ligne
/// choisie : une personne n'a pas de mode, sa directe — retrouvée ou créée à
/// l'envoi, la création étant idempotente côté passerelle — en a un. Vers une
/// conversation chiffrée de bout en bout, tout se scelle sur l'appareil
/// (`ShareDeviceCopier`, #26305) ; ce qui ne se scelle pas est refusé et le
/// motif se dit à la ligne : rien n'y part en clair, ni n'attend dans la file.
@MainActor
final class LiveShareDispatcher: ShareDispatching {
    nonisolated deinit {}

    private let forwardService: MessageForwardServiceProviding
    private let api: APIClientProviding
    private let queue: OfflineMessageQueueing
    private let isOnline: () -> Bool
    private let conversationCreator: ConversationCreating
    private let postService: PostServiceProviding
    private let currentUserId: () -> String
    private let writingAccount: @MainActor () -> String?
    private let destinationGuard: EndToEndDestinationGuard
    private let deviceCopier: ShareDeviceCopier
    private var attempts: [String: ShareAttempt] = [:]

    init(
        forwardService: MessageForwardServiceProviding = MessageForwardService.shared,
        api: APIClientProviding = APIClient.shared,
        queue: OfflineMessageQueueing = OfflineQueue.shared,
        isOnline: @escaping () -> Bool = { NetworkMonitor.shared.isOnline },
        conversationCreator: ConversationCreating = ConversationCreator(),
        postService: PostServiceProviding = PostService.shared,
        currentUserId: @escaping () -> String = { AuthManager.shared.currentUser?.id ?? "" },
        writingAccount: @escaping @MainActor () -> String? = PushTapAddressee.writingAccountId,
        destinationGuard: EndToEndDestinationGuard = EndToEndDestinationGuard(),
        deviceCopier: ShareDeviceCopier = ShareDeviceCopier()
    ) {
        self.forwardService = forwardService
        self.api = api
        self.queue = queue
        self.isOnline = isOnline
        self.conversationCreator = conversationCreator
        self.postService = postService
        self.currentUserId = currentUserId
        self.writingAccount = writingAccount
        self.destinationGuard = destinationGuard
        self.deviceCopier = deviceCopier
    }

    func deliver(_ request: ShareSendRequest, to recipient: ShareRecipient) async -> ShareDeliveryOutcome {
        let outcome: ShareDeliveryOutcome
        switch request.subject {
        case .messages(let messages, let source, _):
            let kept = request.keptMessageIds.compactMap { id in messages.first { $0.id == id } }
            outcome = await forward(kept, piece: nil, source: source, request: request, to: recipient)
        case .piece(let message, let attachmentId, let source, _):
            outcome = await forward([message], piece: attachmentId, source: source, request: request, to: recipient)
        case .incoming(let incoming) where !incoming.media.isEmpty:
            return await once(request, "incoming|\(request.caption)", to: recipient) { await sendIncomingMedia(incoming, request: request, to: recipient, attempt: $0) }
        case .text, .link, .card, .incoming:
            guard let text = request.subject.composedText(caption: request.caption) else {
                return .failed(reason: Self.genericFailure)
            }
            let sent = await once(request, "text|\(text)", to: recipient) { await sendText(text, to: recipient, attempt: $0) }
            // Une story ENVOYÉE allume l'anneau « Envoyer » de son lecteur
            // la passerelle ne sert pas ce geste.
            if case .card(let card) = request.subject, card.kind == .story, sent.conversationId != nil {
                StoryViewerParticipationStore.shared.note(.sent, storyId: card.contentId)
            }
            return sent
        }
        return await appendingCaption(request, after: outcome, to: recipient)
    }

    /// Un message d'un geste part UNE fois par destinataire : « Réessayer » saute ce qui est accepté, et reprend le reste
    /// sous le même identifiant (#26305).
    private func once(_ request: ShareSendRequest, _ part: String, to recipient: ShareRecipient,
                      _ send: @MainActor (ShareAttempt) async -> ShareDeliveryOutcome) async -> ShareDeliveryOutcome {
        let key = "\(request.gestureId)|\(recipient.id)|\(part)"
        let attempt = attempts[key] ?? ShareAttempt()
        attempts[key] = attempt
        if let accepted = attempt.accepted { return accepted }
        let outcome = await send(attempt)
        if outcome.conversationId != nil { attempt.accepted = outcome }
        return outcome
    }

    func createGroup(with people: [ShareRecipient]) async -> ShareRecipient? {
        let ids = people.compactMap(\.userId)
        guard ids.count >= 2, isOnline() else { return nil }
        let body = CreateGroupBody(type: "group", title: nil, participantIds: ids)
        guard let response: APIResponse<APIConversation> = try? await api.post(ConversationsEndpoint.root, body: body) else { return nil }
        return ShareRecipient(conversation: response.data.toConversation(currentUserId: currentUserId()))
    }

    func publish(attachment: MessageAttachment, to target: PublicationTarget) async -> Bool {
        (try? await postService.publishAttachment(
            attachmentId: attachment.id, target: target, content: nil, capturedInApp: attachment.capturedInApp
        )) != nil
    }

    /// La republication directe du rail (`StoryDirectRepost`), vers la cible
    /// cochée dans la feuille (#12644) — aucun second écrivain.
    func republish(card: ShareCard, to target: PublicationTarget) async -> ShareRepublishOutcome {
        do {
            try await StoryDirectRepost.republish(storyId: card.contentId, as: StoryRepostDestination(target))
            return .published
        } catch {
            return .refused(StoryDirectRepost.failureMessage(for: error))
        }
    }

    func resolvedLink(for card: ShareCard) async -> URL? {
        await TrackedShareLink.mint(for: card, gesture: .send, service: postService, isOnline: isOnline())
    }

    // MARK: - Transfert

    /// Les messages partent dans l'ordre ; le premier échec arrête la série pour
    /// ce destinataire. **Qui copie se décide message par message** : la
    /// passerelle recopie ce qu'elle lit, vers une conversation qu'elle lit ;
    /// une source chiffrée ou une destination chiffrée se copie sur l'appareil
    /// (D7, #9224, #26305). Une directe à créer ne naît pas pour un transfert
    /// que la loi refuse.
    private func forward(_ messages: [Message], piece: String?, source: String?, request: ShareSendRequest, to recipient: ShareRecipient) async -> ShareDeliveryOutcome {
        var last: ShareDeliveryOutcome = .failed(reason: Self.genericFailure)
        for message in messages {
            if let refusal = ForwardRefusalReason.local(for: message) { return .failed(reason: refusal.explanation) }
            let behindQueue = last.isQueued
            last = await once(request, "\(message.id)|\(piece ?? "")", to: recipient) { attempt in
                guard let destination = await resolveConversation(recipient) else { return .failed(reason: Self.unreachable) }
                guard message.isSealedFromServer || destination.isEncrypted else {
                    return Self.outcome(await forwardService.forward(
                        message: message, sourceConversationId: source, to: destination.id,
                        chosenDurationSeconds: request.chosenDurationSeconds, forwardedAttachmentIds: piece.map { [$0] }
                    ))
                }
                return await copyOnDevice(message, piece: piece, chosenDurationSeconds: request.chosenDurationSeconds,
                                          to: destination, behindQueue: behindQueue, attempt: attempt)
            }
            if case .failed = last { return last }
        }
        return last
    }

    /// **Une NOUVELLE copie, faite de ce que cet appareil a ouvert.** Ne repart
    /// que du clair que le coffre a authentifié, reconnu par sa provenance
    /// (`isContentDecryptedOnDevice`, #11402) : un texte forgé par la passerelle
    /// ou réécrit après déchiffrement n'en a pas, une pièce qui ne s'ouvre pas
    /// arrête la copie entière — un envoi partiel ne s'annonce jamais « Envoyé ».
    ///
    /// **La copie garde la protection de la source** (#10958), comme un
    /// transfert : la loi de sortie refuse une vue unique et une flamme après
    /// lecture, borne la durée d'une flamme à celle de la source, et le flou
    /// passe à la copie — en ligne comme dans la file hors ligne.
    private func copyOnDevice(_ message: Message, piece: String?, chosenDurationSeconds: Int?,
                              to destination: ResolvedConversation, behindQueue: Bool, attempt: ShareAttempt) async -> ShareDeliveryOutcome {
        var content: ShareDeviceContent
        switch await deviceCopier.content(of: message, piece: piece) {
        case .success(let opened): content = opened
        case .failure(.notOpened): return .failed(reason: Self.undecryptedRefusal)
        case .failure(.sourceUnreadable): return .failed(reason: Self.genericFailure)
        }
        content.protection = Self.copyProtection(of: [message], chosenDurationSeconds: chosenDurationSeconds)
        return destination.isEncrypted
            ? await seal(content, to: destination, attempt: attempt)
            : await postCopy(content, to: destination, behindQueue: behindQueue, attempt: attempt)
    }

    private func seal(_ content: ShareDeviceContent, to destination: ResolvedConversation, attempt: ShareAttempt) async -> ShareDeliveryOutcome {
        await deviceCopier.seal(content, to: destination.id, peerUserId: destination.peerUserId, isDirect: destination.isDirect, attempt: attempt)
    }

    /// La copie vers une conversation que le serveur lit. Ses pièces passent par
    /// la file durable, qui en prend une copie et les téléverse comme un envoi
    /// neuf, même après fermeture de l'app ; le coffre garde les siennes. Cette file
    /// ne porte pas de lieu avec des pièces : il part en message à part, derrière elles.
    private func postCopy(_ content: ShareDeviceContent, to destination: ResolvedConversation, behindQueue: Bool,
                          attempt: ShareAttempt) async -> ShareDeliveryOutcome {
        guard !content.pieces.isEmpty else {
            return await post(Self.request(for: content, as: attempt.clientMessageId), to: destination.id, offlineContent: content.text,
                              protection: content.protection, behindQueue: behindQueue)
        }
        let files = content.pieces.compactMap { URL(string: $0.fileUrl) }
        guard files.count == content.pieces.count else { return .failed(reason: Self.undecryptedRefusal) }
        do {
            try await queue.enqueueMedia(
                sourceMediaURLs: files, kinds: content.pieces.map { Self.attachmentKind(for: $0.mimeType) },
                conversationId: destination.id, content: content.text.isEmpty ? nil : content.text,
                clientMessageId: attempt.clientMessageId, originalLanguage: content.language, replyToId: nil,
                forwardedFromId: content.forwardedFromId, forwardedFromConversationId: nil,
                copyAttachmentsFromClientMessageId: nil, sticker: nil, deletesSourceFiles: false, createdAt: Date(),
                protection: content.protection,
                originalNames: content.pieces.map { $0.originalName.isEmpty ? nil : $0.originalName },
                provenances: nil, bringLink: nil
            )
        } catch {
            return .failed(reason: error.localizedDescription)
        }
        guard let place = content.place else { return .queued(conversationId: destination.id) }
        var beside = ShareDeviceContent(language: content.language, place: place, forwardedFromId: content.forwardedFromId)
        beside.protection = content.protection
        return await post(Self.request(for: beside, as: ClientMessageId.generate()), to: destination.id, offlineContent: "",
                          protection: content.protection, behindQueue: true)
    }

    /// Un sticker par sa référence part comme un nouvel envoi de cette référence,
    /// sans origine ni texte (`ForwardCopy`, #23147).
    private static func request(for content: ShareDeviceContent, as clientMessageId: String) -> SendMessageRequest {
        if let sticker = content.sticker {
            return SendMessageRequest(content: nil, ephemeralDuration: content.protection.ephemeralDurationSeconds,
                                      isBlurred: content.protection.isBlurred ? true : nil,
                                      clientMessageId: clientMessageId, sticker: .byReference(sticker))
        }
        return SendMessageRequest(content: content.text, forwardedFromId: content.forwardedFromId,
                                  ephemeralDuration: content.protection.ephemeralDurationSeconds,
                                  isBlurred: content.protection.isBlurred ? true : nil,
                                  clientMessageId: clientMessageId, location: content.place)
    }

    /// La protection qu'une copie emporte de ses sources : la durée la plus
    /// COURTE parmi les flammes (ramenée au choix de l'auteur), le flou dès
    /// qu'une source le porte. Rien pour une source ordinaire.
    private static func copyProtection(of messages: [Message], chosenDurationSeconds: Int?) -> MessageProtectionIntent {
        let duration = messages.compactMap { $0.contentExitLaw.forward.requestedDuration(chosen: chosenDurationSeconds) }.min()
        return MessageProtectionIntent(ephemeralDurationSeconds: duration, isBlurred: messages.contains(where: \.holdsBlur))
    }

    private func postText(_ text: String, protection: MessageProtectionIntent = .none,
                          to destination: ResolvedConversation, behindQueue: Bool = false, attempt: ShareAttempt) async -> ShareDeliveryOutcome {
        let content = ShareDeviceContent(text: text, protection: protection)
        return destination.isEncrypted
            ? await seal(content, to: destination, attempt: attempt)
            : await postCopy(content, to: destination, behindQueue: behindQueue, attempt: attempt)
    }

    /// D4 : la légende d'un transfert part en message à part, juste après la copie.
    /// Vers une personne, la directe que le transfert vient d'ouvrir se relit
    /// (création idempotente) pour connaître son mode : une légende se scelle
    /// pour une directe chiffrée. Elle suit la copie dans la file quand celle-ci
    /// y attend, pour ne pas arriver avant elle. Elle emporte la protection de
    /// ce qu'elle légende (#10958) : elle ne survit pas à une flamme, elle est
    /// floutée avec un flouté. Une légende refusée se dit à la ligne : « Réessayer »
    /// ne renvoie qu'elle.
    private func appendingCaption(_ request: ShareSendRequest, after outcome: ShareDeliveryOutcome, to recipient: ShareRecipient) async -> ShareDeliveryOutcome {
        let caption = request.caption.trimmingCharacters(in: .whitespacesAndNewlines)
        guard request.captionPlacement == .separateMessage, !caption.isEmpty, outcome.conversationId != nil else { return outcome }
        let sent = await once(request, "caption|\(caption)", to: recipient) { attempt in
            guard let destination = await resolveConversation(recipient) else { return .failed(reason: Self.unreachable) }
            return await postText(caption, protection: Self.copyProtection(of: Self.captioned(request), chosenDurationSeconds: request.chosenDurationSeconds),
                                  to: destination, behindQueue: outcome.isQueued, attempt: attempt)
        }
        return sent.conversationId == nil ? sent : outcome
    }

    /// Ce que la légende accompagne : les messages gardés, ou le porteur de la pièce.
    private static func captioned(_ request: ShareSendRequest) -> [Message] {
        switch request.subject {
        case .messages(let messages, _, _): return request.keptMessageIds.compactMap { id in messages.first { $0.id == id } }
        case .piece(let message, _, _, _): return [message]
        default: return []
        }
    }

    // MARK: - Ce qu'une autre app a remis (relais de l'extension)

    /// Le message qui porte les fichiers d'un partage relayé — les suivants les
    /// recopient côté serveur, comme la reprise d'une fiche d'envoi.
    private var incomingOriginClientMessageId: String?

    /// Ce qu'une autre app a remis, relayé par l'extension : la file durable
    /// (`OfflineQueue`) recopie les fichiers à l'enfilement et les envoie au
    /// retour du réseau, même après fermeture. Vers une conversation chiffrée,
    /// ils se chiffrent sur l'appareil, en ligne seulement.
    private func sendIncomingMedia(_ incoming: ShareIncoming, request: ShareSendRequest, to recipient: ShareRecipient,
                                   attempt: ShareAttempt) async -> ShareDeliveryOutcome {
        guard let destination = await resolveConversation(recipient) else { return .failed(reason: Self.unreachable) }
        guard request.author == nil || request.author == writingAccount() else { return .failed(reason: Self.genericFailure) }
        let conversationId = destination.id
        let files = incoming.media.compactMap(\.fileURL)
        guard files.count == incoming.media.count, !files.isEmpty else { return .failed(reason: Self.genericFailure) }
        let content = request.subject.composedText(caption: request.caption)
        guard !destination.isEncrypted else {
            return await seal(ShareDeviceContent(text: content ?? "", pieces: Self.pieces(of: incoming), bringLink: request.bringLink), to: destination, attempt: attempt)
        }
        let clientMessageId = attempt.clientMessageId
        do {
            if let origin = incomingOriginClientMessageId {
                var item = OfflineQueueItem(
                    id: UUID().uuidString, clientMessageId: clientMessageId, conversationId: conversationId,
                    content: content ?? "", originalLanguage: nil, replyToId: nil, forwardedFromId: nil,
                    forwardedFromConversationId: nil, attachmentIds: nil, localAudioPath: nil,
                    copyAttachmentsFromClientMessageId: origin, copyAttachmentsFromServerMessageId: nil, createdAt: Date()
                )
                item.bringLink = request.bringLink
                try await queue.enqueue(item)
            } else {
                try await queue.enqueueMedia(
                    sourceMediaURLs: files, kinds: incoming.media.map { Self.attachmentKind(for: $0.mimeType) },
                    conversationId: conversationId, content: content, clientMessageId: clientMessageId,
                    originalLanguage: nil, replyToId: nil, forwardedFromId: nil, forwardedFromConversationId: nil,
                    copyAttachmentsFromClientMessageId: nil, sticker: request.sticker, deletesSourceFiles: false, createdAt: Date(),
                    protection: .none, originalNames: incoming.media.map(\.originalName),
                    provenances: incoming.media.map { UploadProvenance.imported(mimeType: $0.mimeType) },
                    bringLink: request.bringLink
                )
                incomingOriginClientMessageId = clientMessageId
            }
            return .queued(conversationId: conversationId)
        } catch {
            return .failed(reason: error.localizedDescription)
        }
    }

    private static func pieces(of incoming: ShareIncoming) -> [MessageAttachment] {
        incoming.media.map { media in
            MessageAttachment(id: media.id, fileName: media.originalName ?? "", originalName: media.originalName ?? "",
                              mimeType: media.mimeType, fileUrl: media.fileURL?.absoluteString ?? "")
        }
    }

    /// Le type que la file attend pour chaque fichier — même table que la
    /// reprise des fiches de l'extension (`SharePendingSendConsumer`).
    private static func attachmentKind(for mime: String) -> String {
        if mime.hasPrefix("image/") { return "image" }
        if mime.hasPrefix("video/") { return "video" }
        if mime.hasPrefix("audio/") { return "audio" }
        return "document"
    }

    // MARK: - Texte, lien, carte

    private func sendText(_ text: String, to recipient: ShareRecipient, attempt: ShareAttempt) async -> ShareDeliveryOutcome {
        guard let destination = await resolveConversation(recipient) else { return .failed(reason: Self.unreachable) }
        return await postText(text, to: destination, attempt: attempt)
    }

    /// En ligne : le POST. Hors ligne : la file durable, rejouée au retour du
    /// réseau même après fermeture de l'app (FIFO, même `clientMessageId`).
    private func post(_ body: SendMessageRequest, to conversationId: String, offlineContent: String?,
                      protection: MessageProtectionIntent = .none, behindQueue: Bool = false) async -> ShareDeliveryOutcome {
        // Un sticker ou un clair a pu se préparer longtemps : la conversation a pu être chiffrée entre-temps.
        guard await !destinationGuard.seals(conversationId) else { return .failed(reason: Self.genericFailure) }
        guard isOnline(), !behindQueue else {
            guard let offlineContent else { return .failed(reason: Self.unreachable) }
            do {
                try await queue.enqueue(OfflineQueueItem(
                    conversationId: conversationId, content: offlineContent,
                    clientMessageId: body.clientMessageId, forwardedFromId: body.forwardedFromId,
                    location: body.location, sticker: body.sticker, protection: protection
                ))
                return .queued(conversationId: conversationId)
            } catch {
                return .failed(reason: error.localizedDescription)
            }
        }
        do {
            let _: APIResponse<SendMessageResponseData> = try await api.post(ConversationsEndpoint.byIdMessages(id: conversationId), body: body)
            return .sent(conversationId: conversationId)
        } catch {
            return .failed(reason: Self.reason(for: error))
        }
    }

    /// La conversation où le partage écrit, et son chiffrement.
    private struct ResolvedConversation {
        let id: String
        let isEncrypted: Bool
        /// Le pair d'un tête-à-tête, pour qui l'appareil scelle ; un groupe n'en a pas.
        let peerUserId: String?
        let isDirect: Bool
    }

    /// Une personne sans conversation en reçoit une, À L'ENVOI et jamais à la
    /// sélection ; hors ligne, la création n'est pas tentée. La création étant
    /// idempotente, elle peut rendre une directe existante CHIFFRÉE : son mode
    /// fait foi, pas celui de la ligne choisie. Le chiffrement se lit par la
    /// loi du fil (#12985) : une conversation vue chiffrée de bout en bout par
    /// ce compte l'est, quel que soit le mode servi.
    private func resolveConversation(_ recipient: ShareRecipient) async -> ResolvedConversation? {
        if let conversationId = recipient.conversationId {
            let sealed = await destinationGuard.seals(conversationId, served: [recipient.isEncrypted ? E2EEWire.mode : nil])
            return ResolvedConversation(id: conversationId, isEncrypted: sealed,
                                        peerUserId: recipient.isGroup ? nil : recipient.userId, isDirect: !recipient.isGroup)
        }
        guard let userId = recipient.userId, isOnline(),
              let created = try? await conversationCreator.createDirectConversation(with: userId, currentUserId: currentUserId()) else { return nil }
        return ResolvedConversation(id: created.id, isEncrypted: await destinationGuard.seals(created.id, served: [created.encryptionMode]),
                                    peerUserId: userId, isDirect: true)
    }

    private static func outcome(_ outcome: ForwardOutcome) -> ShareDeliveryOutcome {
        switch outcome {
        case .sent(let id): return .sent(conversationId: id)
        case .queuedOffline(let id): return .queued(conversationId: id)
        case .failed(let reason): return .failed(reason: reason)
        }
    }

    private static func reason(for error: Error) -> String {
        if let refusal = ForwardRefusalReason.server(error: error) { return refusal.explanation }
        if case let APIError.serverError(_, message) = error { return message ?? genericFailure }
        return (error as? APIError)?.errorDescription ?? error.localizedDescription
    }

    private static var genericFailure: String {
        String(localized: "share.error", defaultValue: "Erreur lors du partage", bundle: .meeshyShare)
    }

    private static var undecryptedRefusal: String {
        String(localized: "share.refused.undecrypted-source",
               defaultValue: "Ce message n’a pas été déchiffré sur cet appareil : il ne peut pas être copié.", bundle: .meeshyShare)
    }

    private static var unreachable: String {
        String(localized: "forward.error.contact-offline", defaultValue: "Cette personne ne peut pas être jointe hors connexion.", bundle: .meeshyShare)
    }

    private struct CreateGroupBody: Encodable {
        let type: String
        let title: String?
        let participantIds: [String]
    }
}
