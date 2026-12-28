import Foundation

/// POURQUOI le repli est une ÉNUMÉRATION : le critère 2 de #4172 interdit le
/// `try?` silencieux — chaque retour au chemin historique DIT sa raison au
/// journal, et un futur drapeau de bascule s'y ajoutera comme un cas, pas
/// comme un booléen anonyme.
enum RaisonDuRepliDeSync: String, Sendable {
    case creanceAbsente = "creance-absente"
    case survolMuet = "survol-muet"
    case syncRefuse = "sync-refuse"
    case cacheVide = "cache-vide"
}

/// LA LISTE LUE PAR `/sync` — la créance et la demande, sans rien savoir du
/// cache : ce que la réponse devient appartient à `ConversationSyncEngine`.
struct ConversationListDelta: Sendable {
    static let collection = "conversations"

    let api: any APIClientProviding
    let client: any SyncDeltaClientProviding
    var identities: any ConversationIdentityHydrating = ConversationIdentityHydrator.shared
    /// La base du compte ; sans elle, aucune fenêtre n'est demandée avec la liste.
    var threads: ThreadSweepStore?
    var servedWindows = ServedThreadWindows.shared
    var requestedLanguages: @Sendable @concurrent () async -> [String]? = { await ReaderPrism.requestedLanguages() }

    /// #10927 — le jeton RAFRAÎCHI s'il était échu : `/sync` part par son propre
    /// client, que la garde d'expiration d'`APIClient` ne couvre pas.
    func credential() async -> SyncDeltaCredential? {
        if let jeton = await api.freshAuthToken() { return .membre(jeton: jeton) }
        if let session = api.anonymousSessionToken { return .invite(session: session) }
        return nil
    }

    /// Une page de la collection `conversations`, le `seq` ANNONCÉ : sans lui
    /// la passerelle ne calcule jamais de trou (`routes/sync/index.ts`).
    func page(
        since: String,
        cursor: String? = nil,
        row: SyncConversationRow? = nil,
        windows: WantedWindows? = nil,
        validator: String? = nil,
        credential: SyncDeltaCredential
    ) async -> SyncDeltaOutcome<APIConversation> {
        let demande = SyncDeltaRequest(
            since: since,
            collections: [Self.collection],
            seq: await SyncSeqTracker.shared.lastSeq.flatMap { Int(exactly: $0) },
            conversationRow: row,
            windows: windows.map { _ in ServedThreadWindows.windowSize },
            languages: windows?.languages,
            validateur: validator,
            cursor: cursor
        )
        return await client.demandeLeDelta(demande, creance: credential, rangeant: APIConversation.self)
    }

    /// Au-delà, la fenêtre se relit par le plein : un retour après des semaines d'absence.
    static let maxPages = 5

    /// Ce qui a changé depuis `since`, en lignes COMPLÈTES (#26660) : elles
    /// portent la forme de `GET /conversations`, personnes réduites comprises,
    /// donc elles passent par la même complétion. Des personnes introuvables
    /// rendent `muet` : la route historique reprend, jamais un nom vide.
    ///
    /// Une page coupée se SUIT (`nextCursor`, #26643) : les pages se fondent en une, dont le `checkpoint` est celui de
    /// la dernière — la seule qui affirme la fenêtre couverte. Une suite qui manque rend `hasMore`, donc le plein, et
    /// ce qui a été servi s'applique quand même. Plusieurs pages ne laissent aucun validateur : l'`ETag` de la première
    /// ne dit rien des suivantes.
    ///
    /// Le PLEIN (`page` depuis l'époque) garde les lignes maigres : juste après
    /// un delta il n'a presque rien à relire, et des lignes complètes y feraient
    /// recomposer l'aperçu de toute la liste.
    func changes(since: String, validator: String?, credential: SyncDeltaCredential) async -> SyncDeltaOutcome<APIConversation> {
        let wanted = await wantedWindows(since: since, credential: credential)
        let first = await completePage(since: since, cursor: nil, windows: wanted, validator: validator, credential: credential)
        if let wanted { keep(first, for: wanted) }
        guard case .delta(var window, _) = first, var cursor = window.conversationsCursor else { return first }
        for _ in 1..<Self.maxPages {
            let next = await completePage(since: since, cursor: cursor, windows: nil, validator: nil, credential: credential)
            guard case let .delta(page, _) = next, page.servesListRows == window.servesListRows else { break }
            window.append(page)
            guard let following = page.conversationsCursor, following != cursor else { break }
            cursor = following
        }
        return .delta(window, validateur: nil)
    }

    struct WantedWindows: Sendable {
        let ownerId: String
        let languages: [String]?
        let absence: Date
    }

    /// Un message entré dans la base depuis le début de l'absence est venu d'un push : les push apportent alors les
    /// fils changés un à un, et les fenêtres les renverraient.
    private func wantedWindows(since: String, credential: SyncDeltaCredential) async -> WantedWindows? {
        guard case .membre(let token) = credential, let ownerId = AccountDeletedSignal.owner(ofJWT: token),
              let threads, let watermark = WireDate.date(from: since), let absence = await servedWindows.absence()
        else { return nil }
        guard !(await threads.holdsMessages(max(absence, watermark))) else {
            servedWindows.caughtUp(absence)
            return nil
        }
        return WantedWindows(ownerId: ownerId, languages: await requestedLanguages(), absence: absence)
    }

    private func keep(_ outcome: SyncDeltaOutcome<APIConversation>, for wanted: WantedWindows) {
        switch outcome {
        case .delta(let page, _):
            servedWindows.note(page.windows.mapValues(\.messages), ownerId: wanted.ownerId, languages: wanted.languages)
            servedWindows.caughtUp(wanted.absence)
        case .inchange:
            servedWindows.caughtUp(wanted.absence)
        case .muet, .refuse:
            break
        }
    }

    private func completePage(
        since: String, cursor: String?, windows: WantedWindows?, validator: String?, credential: SyncDeltaCredential
    ) async -> SyncDeltaOutcome<APIConversation> {
        do {
            let (served, rows) = try await identities.hydrate(
                fetching: { await page(since: since, cursor: cursor, row: .list, windows: windows, validator: validator, credential: credential) },
                conversations: { $0.listRows }
            )
            return served.replacingListRows(with: rows)
        } catch {
            return .muet
        }
    }
}

extension SyncDelta where Row == APIConversation {
    /// L'ancre de la page suivante, quand il y en a une à lire.
    var conversationsCursor: String? {
        guard hasMore, !hasGap else { return nil }
        return collections[ConversationListDelta.collection]?.nextCursor
    }

    var servesListRows: Bool { collections[ConversationListDelta.collection]?.servesListRows ?? false }

    /// La page suivante de la MÊME fenêtre. Le plus récent gagne : une ligne resservie remplace la précédente, une
    /// conversation retirée depuis disparaît des lignes, une revenue quitte les retirées.
    mutating func append(_ page: SyncDelta<APIConversation>) {
        hasMore = page.hasMore || page.hasGap
        checkpoint = page.checkpoint ?? checkpoint
        guard let later = page.collections[ConversationListDelta.collection],
              var held = collections[ConversationListDelta.collection] else { return }
        let served = Set((later.added + later.modified).map(\.id))
        let replaced = served.union(later.deleted)
        held.added = held.added.filter { !replaced.contains($0.id) } + later.added
        held.modified = held.modified.filter { !replaced.contains($0.id) } + later.modified
        held.deleted = held.deleted.filter { !served.contains($0) } + later.deleted
        held.truncated = later.truncated
        held.nextCursor = later.nextCursor
        collections[ConversationListDelta.collection] = held
    }
}

extension SyncDeltaOutcome where Row == APIConversation {
    /// Les lignes complètes de la page ; vide quand elles sont maigres.
    var listRows: [APIConversation] {
        guard case let .delta(delta, _) = self,
              let collection = delta.collections[ConversationListDelta.collection],
              collection.servesListRows
        else { return [] }
        return collection.added + collection.modified
    }

    func replacingListRows(with rows: [APIConversation]) -> SyncDeltaOutcome<APIConversation> {
        guard case .delta(var delta, let validateur) = self,
              var collection = delta.collections[ConversationListDelta.collection],
              collection.servesListRows
        else { return self }
        let boundary = collection.added.count
        collection.added = Array(rows.prefix(boundary))
        collection.modified = Array(rows.dropFirst(boundary))
        delta.collections[ConversationListDelta.collection] = collection
        return .delta(delta, validateur: validateur)
    }
}

/// L'`ETag` du dernier delta de liste APPLIQUÉ EN ENTIER (#26643).
///
/// Un 304 dit « le contenu que tu as déjà » : il ne vaut que si ce contenu a
/// été appliqué. Rejoué après une page coupée ou une réhydratation en échec, il
/// refermerait pour toujours la fenêtre que le moteur voulait relire — aperçus
/// et non-lus resteraient faux. Il est donc lié au compte ET au filigrane que
/// l'application a laissés : tout recul du filigrane le périme.
struct ListDeltaValidator: Sendable, Equatable {
    let owner: String
    let since: Date
    let etag: String

    func presentable(for owner: String, since: Date) -> String? {
        owner == self.owner && since == self.since ? etag : nil
    }
}
