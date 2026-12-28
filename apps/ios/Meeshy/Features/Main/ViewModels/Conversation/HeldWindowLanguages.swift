import Foundation

/// **Les langues dont la fenêtre récente d'un fil détient les traductions, gardées d'une ouverture à l'autre (#26651).**
///
/// Un cache chaud ne redemande pas ses traductions. Sans cette mémoire, une langue ajoutée entre deux ouvertures ne se
/// demandait jamais : le fil rouvert ignorait dans quelles langues il avait été lu. Un seul compte à la fois, les
/// derniers fils lus seulement. Aucun contenu, des codes de langue.
nonisolated struct HeldWindowLanguages {
    static let key = "me.meeshy.conversation.windowLanguages"
    static let capacity = 200
    /// Une fenêtre lue sans filtre porte toutes ses langues.
    private static let every = ["*"]

    private nonisolated struct Entry: Codable {
        let conversationId: String
        let languages: [String]
    }

    private nonisolated struct Book: Codable {
        let ownerId: String
        let entries: [Entry]
    }

    /// `nil` : rien ne survit au processus.
    private let defaults: UserDefaults?

    init(defaults: UserDefaults?) {
        self.defaults = defaults
    }

    static var standard: HeldWindowLanguages { HeldWindowLanguages(defaults: .standard) }

    /// Faux aussi pour un fil inconnu : ses traductions se redemandent une fois.
    func cover(_ wanted: [String]?, of conversationId: String, ownerId: String) -> Bool {
        guard let held = entries(of: ownerId).first(where: { $0.conversationId == conversationId })?.languages else { return false }
        return held == Self.every || Set(wanted ?? Self.every).isSubset(of: held)
    }

    func note(_ languages: [String]?, of conversationIds: Set<String>, ownerId: String) {
        guard let defaults, !conversationIds.isEmpty, !ownerId.isEmpty else { return }
        let noted = conversationIds.map { Entry(conversationId: $0, languages: languages ?? Self.every) }
        let others = entries(of: ownerId).filter { !conversationIds.contains($0.conversationId) }
        let book = Book(ownerId: ownerId, entries: Array((others + noted).suffix(Self.capacity)))
        guard let data = try? JSONEncoder().encode(book) else { return }
        defaults.set(data, forKey: Self.key)
    }

    private func entries(of ownerId: String) -> [Entry] {
        guard let data = defaults?.data(forKey: Self.key),
              let book = try? JSONDecoder().decode(Book.self, from: data), book.ownerId == ownerId else { return [] }
        return book.entries
    }
}
