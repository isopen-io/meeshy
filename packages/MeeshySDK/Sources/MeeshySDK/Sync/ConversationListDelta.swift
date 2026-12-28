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

    /// #10927 — le jeton RAFRAÎCHI s'il était échu : `/sync` part par son propre
    /// client, que la garde d'expiration d'`APIClient` ne couvre pas.
    func credential() async -> SyncDeltaCredential? {
        if let jeton = await api.freshAuthToken() { return .membre(jeton: jeton) }
        if let session = api.anonymousSessionToken { return .invite(session: session) }
        return nil
    }

    /// Une page de la collection `conversations`, le `seq` ANNONCÉ : sans lui
    /// la passerelle ne calcule jamais de trou (`routes/sync/index.ts`). La
    /// relecture complète le tait : elle EST la réponse au trou, et une
    /// passerelle qui en voit un rend des collections vides.
    func page(
        since: String,
        cursor: String? = nil,
        row: SyncConversationRow? = nil,
        validator: String? = nil,
        announcesSeq: Bool = true,
        credential: SyncDeltaCredential
    ) async -> SyncDeltaOutcome<APIConversation> {
        let demande = SyncDeltaRequest(
            since: since,
            collections: [Self.collection],
            seq: announcesSeq ? await SyncSeqTracker.shared.lastSeq.flatMap { Int(exactly: $0) } : nil,
            conversationRow: row,
            validateur: validator,
            cursor: cursor
        )
        return await client.demandeLeDelta(demande, creance: credential, rangeant: APIConversation.self)
    }

    /// Ce qui a changé depuis `since`, en lignes COMPLÈTES (#26660) : elles
    /// portent la forme de `GET /conversations`, personnes réduites comprises,
    /// donc elles passent par la même complétion. Des personnes introuvables
    /// rendent `muet` : la route historique reprend, jamais un nom vide.
    ///
    /// Le PLEIN (`page` depuis l'époque) garde les lignes maigres : juste après
    /// un delta il n'a presque rien à relire, et des lignes complètes y feraient
    /// recomposer l'aperçu de toute la liste.
    func changes(
        since: String,
        cursor: String? = nil,
        validator: String?,
        credential: SyncDeltaCredential
    ) async -> SyncDeltaOutcome<APIConversation> {
        do {
            let (served, rows) = try await identities.hydrate(
                fetching: {
                    await page(since: since, cursor: cursor, row: .list, validator: validator, credential: credential)
                },
                conversations: { $0.listRows }
            )
            return served.replacingListRows(with: rows)
        } catch {
            return .muet
        }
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
