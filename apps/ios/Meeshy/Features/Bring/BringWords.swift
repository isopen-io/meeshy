import Foundation
import MeeshySDK

/// Des mots d'un Bring qui rejoignent la conversation privée (#26050) : une réponse écrite, ou une phrase prête que le
/// serveur ne peut pas inscrire lui-même parce que la conversation est chiffrée. `clientMessageId` reste le même à chaque
/// reprise : une reprise ne double pas le message.
nonisolated struct BringWords: Equatable, Sendable {
    let text: String
    /// La langue d'une phrase prête, celle de l'app ; `nil` : elle se lit dans le texte écrit.
    var language: String?
    let link: BringLink
    var clientMessageId = ClientMessageId.generate()

    static func phrase(_ text: String, link: BringLink) -> BringWords {
        BringWords(text: text, language: Bundle.main.preferredLocalizations.first.map { String($0.prefix(2)) }, link: link)
    }
}

/// Où partent ces mots, et sous quel régime.
@MainActor
protocol BringWordsSending: AnyObject {
    /// Ce que cet appareil sait déjà, sans réseau : `nil` tant qu'il ne connaît pas la conversation.
    func isSealed(with userId: String) async -> Bool?
    /// Envoie sous le régime de la conversation, lu au moment de l'envoi ; un chiffrement impossible lève, rien ne part en clair.
    func send(_ words: BringWords, to userId: String) async throws
    /// N'envoie que si la conversation est chiffrée : en clair, le serveur a déjà inscrit la phrase.
    func sendIfSealed(_ words: BringWords, to userId: String) async throws
    /// La conversation privée, retrouvée ou créée.
    func conversation(with userId: String) async throws -> MeeshyConversation
}

/// Les mêmes chemins que la réponse à une humeur (`MoodReplySender`) : aucun second écrivain.
@MainActor
final class BringWordsSender: BringWordsSending {
    private let messenger: MoodReplySender
    private let destinationGuard: EndToEndDestinationGuard
    private let loaded: @MainActor () async -> [MeeshyConversation]
    private let currentUserId: @MainActor () -> String

    nonisolated deinit {}

    init(messenger: MoodReplySender = MoodReplySender(),
         destinationGuard: EndToEndDestinationGuard = EndToEndDestinationGuard(),
         loaded: @escaping @MainActor () async -> [MeeshyConversation] = BringWordsSender.cachedList,
         currentUserId: @escaping @MainActor () -> String = { AuthManager.shared.currentUser?.id ?? "" }) {
        self.messenger = messenger
        self.destinationGuard = destinationGuard
        self.loaded = loaded
        self.currentUserId = currentUserId
    }

    func isSealed(with userId: String) async -> Bool? {
        guard let row = DirectConversationResolver.loaded(with: userId, in: await loaded(), ledger: destinationGuard.ledger,
                                                          account: destinationGuard.account) else { return nil }
        return await destinationGuard.seals(row.id, served: [row.encryptionMode])
    }

    func send(_ words: BringWords, to userId: String) async throws {
        _ = try await messenger.send(DirectReply(words), to: userId)
    }

    func sendIfSealed(_ words: BringWords, to userId: String) async throws {
        if await isSealed(with: userId) == false { return }
        _ = try await messenger.send(DirectReply(words), to: userId, onlyIfSealed: true)
    }

    func conversation(with userId: String) async throws -> MeeshyConversation {
        if let known = DirectConversationResolver.loaded(with: userId, in: await loaded(), ledger: destinationGuard.ledger,
                                                         account: destinationGuard.account) { return known }
        return try await DirectConversationResolver.resolve(with: userId, ledger: destinationGuard.ledger)
            .toConversation(currentUserId: currentUserId())
    }

    static func cachedList() async -> [MeeshyConversation] {
        switch await CacheCoordinator.shared.conversations.load(for: "list") {
        case .fresh(let list, _), .stale(let list, _): return list
        case .expired, .empty: return []
        }
    }
}

private extension DirectReply {
    init(_ words: BringWords) {
        self.init(text: words.text, language: words.language, bringLink: words.link, clientMessageId: words.clientMessageId)
    }
}
