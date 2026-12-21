import Foundation

/// Règles pures de l'enfilage des mutations non-message : quelles kinds se
/// coalescent, comment fusionner deux reçus de lecture, comment lire le cmid
/// d'un payload encodé. Ne lit que ses entrées.
enum OutboxMutationRules {

    /// **Ce qu'une nouvelle intention REMPLACE** — l'identité sous laquelle
    /// deux lignes de même genre sont « la même chose à jour ».
    ///
    /// L'ancre (`OutboxRecord.conversationId`) ne suffit pas toujours à la
    /// dire. Une réaction de commentaire a pour ancre le `postId` : coalescer
    /// par l'ancre seule ferait qu'un 🤣 posé sur un commentaire écraserait le
    /// 👍 posé sur un AUTRE commentaire du même post, et un retrait de 👍
    /// écraserait la pose de 🤣 sur le même commentaire. Le discriminant est
    /// alors dans le PAYLOAD, pas dans la ligne.
    ///
    /// > Un `.none` est un choix, pas un oubli : `toggleLikePost` ne coalesce
    /// > pas, parce que deux réactions de story au même post sont deux gestes
    /// > distincts que la passerelle compte séparément.
    enum CoalescingScope: Equatable, Sendable {
        /// Rien ne remplace rien : chaque intention garde sa ligne.
        case none
        /// Même genre, même ancre ⇒ la nouvelle remplace les périmées.
        case anchor
        /// Même genre, même ancre **et** mêmes valeurs pour ces clés du
        /// payload JSON. Une clé ABSENTE des deux côtés vaut égalité — une
        /// ligne gravée avant que la clé existe reste comparable.
        case anchorAndPayloadKeys([String])
    }

    /// La portée de coalescence d'un genre. Projetée par `coalescesByAnchor`,
    /// qui ne répond qu'à « y en a-t-il une ? ».
    static func coalescingScope(kind: OutboxKind) -> CoalescingScope {
        switch kind {
        case .toggleLikeComment:
            // #24817 — l'ancre est le postId, donc elle NOMME trop de monde :
            // le geste se reconnaît au (commentId, emoji). Réagir puis retirer
            // la MÊME réaction hors ligne ne doit pas empiler deux lignes qui
            // se contredisent ; réagir à deux commentaires, ou de deux emojis,
            // doit en garder deux.
            return .anchorAndPayloadKeys(["commentId", "emoji"])
        default:
            return coalescesByAnchor(kind: kind) ? .anchor : .none
        }
    }

    /// Whether the given `OutboxKind` should coalesce-on-enqueue: every new
    /// row for the same conversationId anchor supersedes earlier
    /// `.pending` / `.failed` rows of the same kind. Reserved for kinds
    /// whose payload is **monotonically idempotent** — applying only the
    /// latest one alone is equivalent to applying every intermediate one
    /// in sequence.
    ///
    /// Currently includes only `.markAsRead`: le curseur de lecture n'avance
    /// que vers l'avant, si bien qu'une conversation de groupe animée qui
    /// déclenche `markAsRead` à chaque message entrant peut réduire 17 rows
    /// empilées à une seule — les identifiants lus des rows périmées étant
    /// fusionnés dans la survivante par `mergeMarkAsReadPayloads`, aucune
    /// lecture n'est perdue au passage. Other latest-state kinds
    /// (profile / settings / conversation updates) might be added later,
    /// but each needs a case-by-case audit to confirm intermediate states
    /// can be safely dropped.
    static func coalescesByAnchor(kind: OutboxKind) -> Bool {
        switch kind {
        case .markAsRead:
            return true
        case .toggleBookmarkPost:
            // #15997 — anchor = postId : enregistrer puis retirer hors ligne
            // ne rejoue que le dernier état. La ligne porte l'état voulu, et
            // la passerelle le pose sans compter deux fois.
            return true
        case .markStoryViewed:
            // R6 — anchor = storyId : re-voir la même story remplace le row
            // pendant/failed précédent (le « vu » est binaire et idempotent) ;
            // des stories différentes ont des anchors différents et sont
            // toutes conservées.
            return true
        case .updateProfile:
            // #24933 — anchor = le témoin global : une édition de profil n'a
            // qu'une cible, soi. Deux enregistrements successifs faits hors
            // ligne ne doivent pas partir deux fois, et le second ne doit pas
            // ÉCRASER le premier : la ligne survivante porte la FUSION clé par
            // clé des deux corps (`mergeUpdateProfilePayloads`), parce que
            // l'appelant omet les champs intacts. C'est l'exact contrat que
            // `SettingsActionQueue` tenait avant d'être réunie ici.
            return true
        default:
            return false
        }
    }

    /// outbox-05 — fusionne le payload `.markAsRead` entrant avec toutes les
    /// rows périmées qu'il remplace, au lieu de jeter leurs `messageIds`
    /// (reçus de lecture exacte). Décodage tolérant : une row legacy
    /// indécodable est ignorée, jamais un enqueue planté.
    static func mergeMarkAsReadPayloads(newest: Data, stale: [Data]) -> Data {
        let decoder = JSONDecoder()
        guard let newestPayload = try? decoder.decode(MarkAsReadPayload.self, from: newest) else {
            return newest
        }
        let staleDecoded = stale.compactMap { try? decoder.decode(MarkAsReadPayload.self, from: $0) }

        let informed = (staleDecoded.map(\.messageIds) + [newestPayload.messageIds]).compactMap { $0 }
        let mergedMessageIds: [String]?
        if informed.isEmpty {
            mergedMessageIds = nil
        } else {
            var seen = Set<String>()
            mergedMessageIds = informed.flatMap { $0 }.filter { seen.insert($0).inserted }
        }

        var mergedLanguages: [String: String] = [:]
        for languages in staleDecoded.map(\.messageLanguages) + [newestPayload.messageLanguages] {
            guard let languages else { continue }
            mergedLanguages.merge(languages, uniquingKeysWith: { _, new in new })
        }

        let merged = MarkAsReadPayload(
            clientMutationId: newestPayload.clientMutationId,
            conversationId: newestPayload.conversationId,
            messageIds: mergedMessageIds,
            language: newestPayload.language,
            messageLanguages: mergedLanguages.isEmpty ? nil : mergedLanguages,
            caughtUpToMessageId: newestPayload.caughtUpToMessageId
        )
        return (try? JSONEncoder().encode(merged)) ?? newest
    }

    /// #24933 — fusionne le corps de l'édition de profil entrante avec celui
    /// des lignes qu'elle remplace, au lieu de les jeter.
    ///
    /// La fusion est clé par clé, la plus récente gagnant : un enregistrement
    /// OMET les champs intacts, donc un remplacement en bloc perdrait en
    /// silence un champ qu'une édition encore en file était seule à porter. Les
    /// périmées arrivent de la plus ANCIENNE à la plus récente (l'appelant les
    /// lit ordonnées par `createdAt`), si bien que le pli respecte la
    /// chronologie.
    ///
    /// `avatarUrl` suit la même règle : la dernière intention non nulle gagne,
    /// et une édition qui ne touche pas l'avatar ne l'efface pas.
    ///
    /// Décodage tolérant, comme `mergeMarkAsReadPayloads` : une ligne
    /// indécodable est ignorée, jamais un enfilage planté.
    static func mergeUpdateProfilePayloads(newest: Data, stale: [Data]) -> Data {
        let decoder = JSONDecoder()
        guard let newestPayload = try? decoder.decode(UpdateProfilePayload.self, from: newest) else {
            return newest
        }
        let ordered = stale.compactMap { try? decoder.decode(UpdateProfilePayload.self, from: $0) }
            + [newestPayload]

        var fields: Data?
        var avatarUrl: String?
        for payload in ordered {
            if let incoming = payload.fields {
                fields = fields.map { ProfileFieldsBody.merged(previous: $0, incoming: incoming) } ?? incoming
            }
            if let url = payload.avatarUrl { avatarUrl = url }
        }

        let merged = UpdateProfilePayload(
            clientMutationId: newestPayload.clientMutationId,
            fields: fields,
            avatarUrl: avatarUrl
        )
        return (try? JSONEncoder().encode(merged)) ?? newest
    }

    /// Reads the top-level `clientMutationId` field from a JSON-encoded
    /// payload without requiring the payload type to expose a protocol.
    static func extractClientMutationId(from payload: Data) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: payload) as? [String: Any],
              let cmid = object["clientMutationId"] as? String else {
            return nil
        }
        return ClientMutationId.isValid(cmid) ? cmid : nil
    }

    /// Deux charges désignent-elles le MÊME geste au regard de `keys` ?
    ///
    /// Lecture tolérante, comme `extractClientMutationId` : une charge
    /// indécodable ne remplace personne (`false`) plutôt que de faire échouer
    /// l'enfilage. Une clé absente des deux côtés vaut égalité — c'est ce qui
    /// rend une ligne gravée avant l'arrivée de la clé encore comparable.
    static func payloadsDesignateSameGesture(_ lhs: Data, _ rhs: Data, keys: [String]) -> Bool {
        guard let left = try? JSONSerialization.jsonObject(with: lhs) as? [String: Any],
              let right = try? JSONSerialization.jsonObject(with: rhs) as? [String: Any] else {
            return false
        }
        return keys.allSatisfy { key in
            (left[key] as? String) == (right[key] as? String)
        }
    }
}
