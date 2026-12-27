import Foundation

/// Ce qu'une passe réussie a rapporté d'une conversation : le dernier message que sa ligne annonçait, dans les langues
/// demandées.
nonisolated struct ConversationPrefetchMark: Codable, Equatable, Sendable {
    let latest: String
    /// La page servie était vide : il n'y a rien à détenir de ce fil.
    let emptyThread: Bool
}

/// **Les passes réussies, gardées d'un lancement à l'autre (#26651).**
///
/// Un fil de moins de vingt messages ne remplit jamais l'écran que le préchargement vise : sans cette mémoire il se
/// relisait en entier à chaque lancement, même inchangé. Une marque ne vaut que si la base détient encore ce dernier
/// message (`needsPrefetch`) : une base purgée se précharge de nouveau. Un seul compte à la fois, et seulement les
/// conversations de la dernière passe.
nonisolated struct ConversationPrefetchLedger {
    static let key = "me.meeshy.conversationPrefetch.marks"

    private nonisolated struct Book: Codable {
        let ownerId: String
        let marks: [String: ConversationPrefetchMark]
    }

    /// `nil` : rien ne survit au processus.
    private let defaults: UserDefaults?

    init(defaults: UserDefaults?) {
        self.defaults = defaults
    }

    func marks(of ownerId: String) -> [String: ConversationPrefetchMark] {
        guard let data = defaults?.data(forKey: Self.key),
              let book = try? JSONDecoder().decode(Book.self, from: data), book.ownerId == ownerId else { return [:] }
        return book.marks
    }

    func record(_ completed: [String: ConversationPrefetchMark], of ownerId: String, among conversationIds: Set<String>) {
        guard let defaults, !completed.isEmpty, !ownerId.isEmpty else { return }
        let kept = marks(of: ownerId).filter { conversationIds.contains($0.key) }
        let book = Book(ownerId: ownerId, marks: kept.merging(completed) { _, latest in latest })
        guard let data = try? JSONEncoder().encode(book) else { return }
        defaults.set(data, forKey: Self.key)
    }
}
