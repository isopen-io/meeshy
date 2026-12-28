import Foundation

/// LA RELECTURE COMPLÈTE PAR `/sync`, page après page : ce que la liste garde,
/// ce qu'elle oublie, et la fenêtre qu'il reste à relire par la route riche.
///
/// La DERNIÈRE parole de la passerelle sur une conversation l'emporte. Une ligne
/// resservie remplace la précédente ; une ligne fermée retire la sienne, comme la
/// route historique, qui ne la sert pas. Une sortie retire la ligne d'une page
/// PRÉCÉDENTE, jamais celle de sa propre page : une ligne active n'est servie que
/// là où le lecteur siège.
struct ConversationFullRead {
    private let cached: [String: MeeshyConversation]
    private var served: [String: MeeshyConversation] = [:]
    private var departed: Set<String> = []

    /// La borne des lignes que la route riche doit relire ; `nil` : aucune.
    private(set) var rereadSince: Date?

    init(cached: [MeeshyConversation]) {
        self.cached = Dictionary(cached.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }

    /// La liste relue, sans ordre : `saveSorted` la trie.
    var list: [MeeshyConversation] { Array(served.values) }

    /// Les conversations de la liste d'avant que la passerelle dit parties.
    var departures: [String] { departed.sorted() }

    mutating func apply(rows: [MeeshyConversation], departures: [String]) {
        departures.forEach { remove($0) }
        for row in rows {
            guard row.isActive else {
                remove(row.id)
                continue
            }
            departed.remove(row.id)
            // Une ligne NEUVE n'entre que riche : la route riche l'ajoute.
            served[row.id] = cached[row.id].map {
                ConversationDeltaRules.fusionneLigneDeSync(existante: $0, recue: row)
            }
        }
        rereadSince = [rereadSince, ConversationDeltaRules.fenetreDeRehydratation(servies: rows, cache: cached)]
            .compactMap { $0 }
            .min()
    }

    private mutating func remove(_ id: String) {
        served[id] = nil
        if cached[id] != nil { departed.insert(id) }
    }
}
