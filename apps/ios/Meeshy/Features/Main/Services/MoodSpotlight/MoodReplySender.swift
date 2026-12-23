import Foundation
import MeeshyE2EE
import MeeshySDK

/// Envoie une réponse à une humeur en `storyReplyToId` dans la conversation
/// DIRECTE avec son auteur — la dernière qui existe, sinon une neuve
/// (`DirectConversationResolver`, la cascade de la réponse amorcée).
protocol MoodReplySending: Sendable {
    /// Rend l'identifiant de la conversation où la réponse est partie.
    func sendReply(_ text: String, to entry: StatusEntry) async throws -> String
}

/// La même réponse, pour toute publication citée : story, humeur (#21950).
protocol StoryReplySending: Sendable {
    /// Rend l'identifiant de la conversation où la réponse est partie.
    func sendReply(_ text: String, postId: String, authorId: String) async throws -> String
}

/// Des mots envoyés depuis un autre écran que la conversation, et ce à quoi ils répondent : une publication, ou un Bring.
nonisolated struct DirectReply: Sendable {
    let text: String
    /// `nil` : la langue se lit dans le texte.
    var language: String?
    var storyId: String?
    var bringLink: BringLink?
    /// Le compte qui l'a écrite (#26050) : sous un autre, elle ne part pas. `nil` : elle n'est liée à aucun.
    var author: String?
    var clientMessageId = ClientMessageId.generate()
}

@MainActor
final class MoodReplySender: MoodReplySending, StoryReplySending {
    nonisolated deinit {}

    private let conversations: ConversationServiceProviding
    private let messages: MessageServiceProviding
    private let endToEnd: any EndToEndMessagingProviding
    private let replyQueue: NotificationReplyQueueing
    private let injectedPersistence: OptimisticMessagePersisting?
    private let currentUserId: @MainActor () -> String?
    private let writingAccount: @MainActor () -> String?
    private let injectedPrepareReplyQueue: (@MainActor () async -> Void)?
    // `@concurrent` écrit : sans isolement, sous NonisolatedNonsendingByDefault ce type devient
    // `nonisolated(nonsending)`, dont les métadonnées manquent au runtime d'iOS 16 et 17 (#8182).
    private let composingLanguages: @concurrent @Sendable () async -> [String]
    /// La loi du fil : mémoire du compte, mode servi, cache (#12641, #12985).
    private let destinationGuard: EndToEndDestinationGuard

    private var messagePersistence: OptimisticMessagePersisting {
        injectedPersistence ?? DependencyContainer.shared.messagePersistence
    }

    private var prepareReplyQueue: @MainActor () async -> Void {
        injectedPrepareReplyQueue ?? {
            await OfflineQueue.shared.configure(pool: DependencyContainer.shared.database.pool)
        }
    }

    init(
        conversations: ConversationServiceProviding = ConversationService.shared,
        messages: MessageServiceProviding = MessageService.shared,
        endToEnd: any EndToEndMessagingProviding = EndToEndMessagingRuntime.shared,
        replyQueue: NotificationReplyQueueing = OfflineQueue.shared,
        messagePersistence: OptimisticMessagePersisting? = nil,
        currentUserId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
        writingAccount: @escaping @MainActor () -> String? = PushTapAddressee.writingAccountId,
        prepareReplyQueue: (@MainActor () async -> Void)? = nil,
        composingLanguages: @escaping @concurrent @Sendable () async -> [String] = {
            // Défaut de COMPOSITION (langue proposée, repli « fr ») — pas une lecture (#11875).
            await MainActor.run { AuthManager.shared.currentUser?.preferredContentLanguages ?? [] }
        },
        destinationGuard: EndToEndDestinationGuard = EndToEndDestinationGuard()
    ) {
        self.destinationGuard = destinationGuard
        self.conversations = conversations
        self.messages = messages
        self.endToEnd = endToEnd
        self.replyQueue = replyQueue
        self.injectedPersistence = messagePersistence
        self.currentUserId = currentUserId
        self.writingAccount = writingAccount
        self.injectedPrepareReplyQueue = prepareReplyQueue
        self.composingLanguages = composingLanguages
    }

    func sendReply(_ text: String, to entry: StatusEntry) async throws -> String {
        try await sendReply(text, postId: entry.id, authorId: entry.userId)
    }

    func sendReply(_ text: String, postId: String, authorId: String) async throws -> String {
        try await send(DirectReply(text: text, storyId: postId), to: authorId)
    }

    /// `onlyIfSealed` : rien ne part vers une conversation en clair, où le serveur a déjà inscrit ces mots.
    func send(_ reply: DirectReply, to authorId: String, onlyIfSealed: Bool = false) async throws -> String {
        let conversation = try await DirectConversationResolver.resolve(with: authorId, conversations: conversations,
                                                                        ledger: destinationGuard.ledger)
        let detected = ConversationViewModel.composeLanguage(for: reply.text, preferred: await composingLanguages())
        let language = reply.language ?? detected
        let isSealed = await destinationGuard.seals(conversation.id, served: [conversation.encryptionMode])
        try requireAuthor(of: reply)
        guard isSealed else {
            if !onlyIfSealed { try await sendThroughOutbox(reply, language: language, conversationId: conversation.id) }
            return conversation.id
        }
        try await sendSealed(reply, language: language, to: authorId, conversationId: conversation.id)
        return conversation.id
    }

    /// Le compte a changé pendant l'envoi : ces mots ne partent pas au nom d'un autre.
    private func requireAuthor(of reply: DirectReply) throws {
        guard let author = reply.author, author != writingAccount() else { return }
        throw EndToEndSendRefusal.recipientUnsealable
    }

    /// **Le chiffrement suit le RÉGIME de la conversation, jamais
    /// l'opportunité** (#3707) — la MÊME règle que le composer. Dans une directe
    /// chiffrée, la réponse part sous libsignal, pour chaque appareil, l'humeur
    /// citée DANS le chiffré (#26120) et en clair le temps de la transition, et
    /// n'entre jamais dans la file (qui rejoue en clair). Ailleurs elle part en
    /// clair, même vers un pair qui a des clés : la passerelle y refuse un chiffré.
    private func sendSealed(_ reply: DirectReply, language: String, to peerUserId: String, conversationId: String) async throws {
        guard let senderUserId = currentUserId(), !senderUserId.isEmpty else { throw EndToEndSendRefusal.recipientUnsealable }
        let clientMessageId = reply.clientMessageId
        let content = E2EEContent(
            text: reply.text, language: language, replyTo: nil,
            conversationId: conversationId, clientMessageId: clientMessageId, sentAt: Date(),
            storyReplyTo: reply.storyId
        )
        guard await endToEnd.remember(content, from: senderUserId, as: [clientMessageId]) else {
            throw EndToEndSendRefusal.sessionUnavailable
        }
        try requireAuthor(of: reply)
        let messages = messages
        let sent = try await endToEnd.deliver(content, from: senderUserId, to: peerUserId) { sealed in
            do {
                var request = SendMessageRequest.libsignal(
                    clientMessageId: clientMessageId, storyReplyToId: reply.storyId, senderDeviceId: sealed.senderDeviceId,
                    envelopes: sealed.envelopes, unapprovedOwnDevices: sealed.unapprovedOwnDevices
                )
                request.bringLink = reply.bringLink
                try await self.requireAuthor(of: reply)
                return try await messages.send(conversationId: conversationId, request: request)
            } catch let error as MeeshyError {
                if case .rejected(let rejection) = error, let mismatch = rejection.e2eeMismatch { throw mismatch }
                throw error
            }
        }
        await endToEnd.remember(content, from: senderUserId, as: [sent.id])
    }

    /// **La réponse en clair suit le chemin de toute réponse hors de la
    /// conversation** (#10820, même forme que `CallDeclineMessenger`) : la bulle
    /// s'inscrit dans la conversation directe, la file garde la réponse et sa
    /// citation, puis l'envoi direct tente sa chance. Hors ligne, la file la
    /// rejoue au retour du réseau ; le serveur déduplique par `clientMessageId`.
    /// Une réponse CHIFFRÉE n'entre jamais dans la file, qui rejoue en clair.
    private func sendThroughOutbox(_ reply: DirectReply, language: String, conversationId: String) async throws {
        var item = OfflineQueueItem(
            conversationId: conversationId,
            content: reply.text,
            clientMessageId: reply.clientMessageId,
            originalLanguage: language,
            storyReplyToId: reply.storyId
        )
        item.bringLink = reply.bringLink
        if let userId = currentUserId() {
            try? await messagePersistence.insertOptimistic(
                MessageRecord.optimisticText(item: item, senderId: userId, replyToId: nil)
            )
        }
        await prepareReplyQueue()
        try requireAuthor(of: reply)
        let queued = (try? await replyQueue.enqueue(item)) != nil
        do {
            try requireAuthor(of: reply)
            var request = SendMessageRequest(
                content: reply.text,
                originalLanguage: language,
                storyReplyToId: reply.storyId,
                clientMessageId: item.clientMessageId
            )
            request.bringLink = reply.bringLink
            _ = try await messages.send(conversationId: conversationId, request: request)
        } catch {
            guard !queued else { return }
            try? await messagePersistence.markOptimisticFailed(localId: item.clientMessageId, reason: error.localizedDescription)
            throw error
        }
    }
}
