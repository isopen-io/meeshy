import Foundation

/// CE QU'UN DELTA DE LISTE A LU PAR `/sync`, page après page (#26660).
///
/// Les lignes complètes viennent par pages de 100 au plus, des plus anciennes aux
/// plus récentes. Une page coupée mène à la suivante par son `nextCursor` : après
/// une longue absence, l'app lit ce qui a changé, jamais toute la liste.
struct ConversationDeltaRead: Sendable {
    /// La borne d'Android (`SyncDeltaClient.MAX_PAGES`), 2 000 conversations.
    /// Au-delà, la relecture complète reprend.
    static let maxPages = 20

    struct Page: Sendable {
        let rows: [MeeshyConversation]
        let departures: [String]
        /// Les lignes de `GET /conversations` ; sinon les maigres d'une
        /// passerelle antérieure.
        let servesListRows: Bool
        /// La liste telle qu'elle était AVANT la demande de CETTE page : un
        /// message appliqué depuis n'est pas recouvert (#18936).
        let listedBefore: [MeeshyConversation]
    }

    enum End: Sendable {
        /// 304 : rien à peindre, rien à avancer.
        case unchanged
        /// La dernière page est lue : son `checkpoint` couvre toute la fenêtre.
        /// L'`etag` ne vaut que d'une page unique, dont il hache le corps.
        case whole(checkpoint: String?, etag: String?)
        /// Trou, plafond de pages, ou coupe sans suite : la fenêtre reste
        /// ouverte et la relecture complète reprend.
        case cut
        /// Une page a manqué : la route historique reprend, sur la même fenêtre.
        case interrupted(RaisonDuRepliDeSync)
    }

    let pages: [Page]
    let end: End
}

extension ConversationListDelta {
    /// Lit la fenêtre ouverte à `since`. `listed` rend la liste du cache au départ
    /// de chaque page ; `stillMine` dit, avant d'en demander une autre, si le
    /// compte qui lit est toujours le compte actif.
    func read(
        since: String,
        validator: String?,
        credential: SyncDeltaCredential,
        readerId: String,
        listed: () async -> [MeeshyConversation],
        stillMine: () async -> Bool
    ) async -> ConversationDeltaRead {
        var pages: [ConversationDeltaRead.Page] = []
        var cursor: String?
        while pages.count < ConversationDeltaRead.maxPages {
            let listedBefore = await listed()
            let outcome = await changes(
                since: since, cursor: cursor, validator: pages.isEmpty ? validator : nil, credential: credential
            )
            switch outcome {
            case .muet:
                return ConversationDeltaRead(pages: pages, end: .interrupted(.survolMuet))
            case .refuse:
                return ConversationDeltaRead(pages: pages, end: .interrupted(.syncRefuse))
            case .inchange:
                // Seule la première page présente un validateur : plus loin, un
                // 304 ne répond à rien.
                return ConversationDeltaRead(pages: pages, end: pages.isEmpty ? .unchanged : .interrupted(.survolMuet))
            case let .delta(delta, etag):
                let collection = delta.collections[Self.collection]
                let rows = await ConversationSyncEngine.mapConversationsOffMain(
                    (collection?.added ?? []) + (collection?.modified ?? []), userId: readerId
                )
                pages.append(ConversationDeltaRead.Page(
                    rows: rows,
                    departures: collection?.deleted ?? [],
                    servesListRows: collection?.servesListRows ?? false,
                    listedBefore: listedBefore
                ))
                guard !delta.hasGap else { return ConversationDeltaRead(pages: pages, end: .cut) }
                guard delta.hasMore || collection?.truncated == true else {
                    return ConversationDeltaRead(pages: pages, end: .whole(
                        checkpoint: delta.checkpoint, etag: pages.count == 1 ? etag : nil
                    ))
                }
                guard let next = collection?.listRowsCursor(after: cursor), await stillMine() else {
                    return ConversationDeltaRead(pages: pages, end: .cut)
                }
                cursor = next
            }
        }
        return ConversationDeltaRead(pages: pages, end: .cut)
    }
}

extension SyncDeltaCollection {
    /// L'ancre de la page suivante d'une page de lignes complètes, relayée telle
    /// quelle. `nil` quand rien n'est à suivre : des lignes maigres, dont la
    /// relecture complète reste le chemin, ou une ancre qui n'avance pas et
    /// resservirait la même page.
    func listRowsCursor(after cursor: String?) -> String? {
        guard servesListRows, let nextCursor, nextCursor != cursor else { return nil }
        return nextCursor
    }
}

/// CE QUE LES PAGES D'UN DELTA CHANGENT À LA LISTE, dans l'ordre où la passerelle
/// les a servies : sa DERNIÈRE parole sur une conversation l'emporte.
struct ConversationDeltaFold {
    private let cached: [MeeshyConversation]
    private var active: [String: MeeshyConversation] = [:]
    private var departed: Set<String> = []

    /// La liste fusionnée, sans ordre : `saveSorted` la trie.
    private(set) var list: [MeeshyConversation]
    /// La borne des lignes que la route riche doit relire ; `nil` : aucune.
    private(set) var rereadSince: Date?

    /// `cached` : la liste au moment d'écrire, une fois toutes les pages lues.
    init(cached: [MeeshyConversation]) {
        self.cached = cached
        list = cached
    }

    /// Les conversations parties, dont le fil et la recherche s'oublient.
    var departures: [String] { departed.sorted() }

    /// Les lignes servies qui restent dans la liste, à indexer.
    var written: [MeeshyConversation] { Array(active.values) }

    mutating func apply(_ page: ConversationDeltaRead.Page) {
        let (deltas, reread) = ConversationDeltaRules.lignesAAppliquer(
            page.rows, completes: page.servesListRows, avant: page.listedBefore, maintenant: cached
        )
        let (merged, removedIds) = ConversationDeltaRules.mergeDeltaConversations(
            existing: list,
            deltas: deltas,
            tombstoneIds: ConversationDeltaRules.sortiesAAppliquer(
                page.departures, servies: page.rows, completes: page.servesListRows
            )
        )
        list = merged
        for row in deltas where row.isActive {
            active[row.id] = row
            departed.remove(row.id)
        }
        for id in removedIds {
            active[id] = nil
            departed.insert(id)
        }
        rereadSince = [rereadSince, reread].compactMap { $0 }.min()
    }
}
