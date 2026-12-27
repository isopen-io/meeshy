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
        validator: String? = nil,
        credential: SyncDeltaCredential
    ) async -> SyncDeltaOutcome<APIConversation> {
        let demande = SyncDeltaRequest(
            since: since,
            collections: [Self.collection],
            seq: await SyncSeqTracker.shared.lastSeq.flatMap { Int(exactly: $0) },
            validateur: validator,
            cursor: cursor
        )
        return await client.demandeLeDelta(demande, creance: credential, rangeant: APIConversation.self)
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
