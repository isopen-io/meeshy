import Foundation

/// **« Toujours traduire cette conversation » ne se propose qu'une fois par conversation** (#26427), pour chaque compte
/// de l'appareil. Seules les conversations où l'offre a paru sont écrites, et la liste est bornée.
protocol ConversationTranslationOfferMemoryProviding {
    func wasShown(_ conversationId: String, to accountId: String) -> Bool
    func remember(_ conversationId: String, for accountId: String)
}

final class ConversationTranslationOfferMemory: ConversationTranslationOfferMemoryProviding {
    static let shared = ConversationTranslationOfferMemory()
    static let capacity = 1_000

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

    private func shown(to accountId: String) -> [String] {
        defaults.stringArray(forKey: Self.key(accountId)) ?? []
    }

    private static func key(_ accountId: String) -> String { "conversation.translation-offer.\(accountId)" }
}
