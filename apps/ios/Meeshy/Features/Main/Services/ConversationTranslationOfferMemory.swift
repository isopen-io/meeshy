import Foundation

/// **« Toujours traduire cette conversation » ne se propose qu'une fois par conversation** (#26427), pour chaque compte
/// de l'appareil. Seules les conversations où l'offre a paru sont écrites, la liste est bornée, et la déconnexion
/// l'efface (`purgeAll`), comme sur le web.
protocol ConversationTranslationOfferMemoryProviding {
    func wasShown(_ conversationId: String, to accountId: String) -> Bool
    func remember(_ conversationId: String, for accountId: String)
}

final class ConversationTranslationOfferMemory: ConversationTranslationOfferMemoryProviding {
    static let capacity = 1_000
    private static let prefix = "conversation.translation-offer."

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    nonisolated deinit {}

    func wasShown(_ conversationId: String, to accountId: String) -> Bool {
        shown(to: accountId).contains(conversationId)
    }

    func remember(_ conversationId: String, for accountId: String) {
        let others = shown(to: accountId).filter { $0 != conversationId }
        defaults.set(Array(([conversationId] + others).prefix(Self.capacity)), forKey: Self.key(accountId))
    }

    /// La déconnexion efface la mémoire de TOUS les comptes de l'appareil, comme les récents du panneau d'ajout.
    static func purgeAll(in defaults: UserDefaults = .standard) {
        defaults.dictionaryRepresentation().keys
            .filter { $0.hasPrefix(prefix) }
            .forEach { defaults.removeObject(forKey: $0) }
    }

    private func shown(to accountId: String) -> [String] {
        defaults.stringArray(forKey: Self.key(accountId)) ?? []
    }

    private static func key(_ accountId: String) -> String { prefix + accountId }
}
