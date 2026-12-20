import Foundation

/// **Les octets du corps de `PATCH /users/me`**, et les trois seules questions
/// qu'on leur pose hors ligne : portent-ils une édition, portent-ils une clé que
/// le schéma refuse, et que donne leur fusion avec l'édition suivante.
///
/// ## Pourquoi des OCTETS et non des champs
///
/// `UpdateProfileRequest` porte douze champs (prénom, nom, nom affiché, bio,
/// trois langues, voix publique, ville, cercle de la ville, accent, traduction
/// automatique). `UpdateProfilePayload` en déclarait TROIS jusqu'à #24933 :
/// enfiler une édition de profil à travers lui en aurait perdu neuf au rejeu,
/// sans qu'aucun témoin ne rougisse — et un treizième champ ajouté demain en
/// aurait perdu dix. Les octets, eux, emportent ce que l'appelant a encodé, ni
/// plus ni moins, et un champ neuf voyage sans qu'on y pense.
///
/// C'est le choix déjà fait par `UpdateSettingsPayload.body` pour la même
/// raison, et pour la même route-famille.
public enum ProfileFieldsBody {

    /// Les clés que `updateUserProfileSchema` (`packages/shared/utils/validation.ts`,
    /// `.strict()`) ne déclare PAS et qui, présentes, font rejeter la requête
    /// ENTIÈRE en 400 — donc perdent aussi les champs légitimes du même corps.
    /// L'avatar part par sa propre route (`PATCH /users/me/avatar`,
    /// `updateAvatarSchema`), jamais dans ce corps.
    public static let keysTheStrictSchemaRefuses: Set<String> = ["avatar", "avatarUrl"]

    /// Un corps vide (`{}`), illisible ou sans aucune clé ne porte aucune
    /// édition : l'envoyer coûterait un aller-retour pour ne rien écrire.
    public static func carriesAnEdit(_ data: Data?) -> Bool {
        guard let keys = keys(of: data) else { return false }
        return !keys.isEmpty
    }

    /// Fail-closed : une charge illisible est traitée comme SANS clé interdite,
    /// parce qu'elle ne porte alors aucune édition non plus (`carriesAnEdit`
    /// rend `false` sur la même entrée) et qu'elle ne partira pas.
    public static func carriesAKeyTheSchemaRefuses(_ data: Data?) -> Bool {
        guard let keys = keys(of: data) else { return false }
        return !keys.isDisjoint(with: keysTheStrictSchemaRefuses)
    }

    /// **Fusion clé par clé, la plus récente gagnant** — jamais un remplacement
    /// en bloc.
    ///
    /// Un appelant DIFFÉRENCIE son édition contre l'état d'avant et OMET les
    /// champs intacts (`ProfileView.saveProfile`). Si une édition encore en file
    /// porte un champ que la suivante ne retouche pas — une bio effacée au
    /// premier enregistrement, puis seul le nom affiché changé au second, le
    /// réseau toujours coupé —, un remplacement en bloc jetterait en silence le
    /// champ du premier : le serveur ne l'apprendrait jamais. Fusionner à la
    /// clé laisse la dernière soumission gagner champ par champ pendant que
    /// tout autre champ encore en attente survit.
    ///
    /// Tolérant dans les deux sens : si l'un des côtés ne se lit pas comme un
    /// objet JSON, la fusion rend l'ENTRANT verbatim — la dernière intention de
    /// l'utilisateur, jamais une charge inventée.
    public static func merged(previous: Data, incoming: Data) -> Data {
        guard let previousObject = object(of: previous),
              let incomingObject = object(of: incoming) else {
            return incoming
        }
        let merged = previousObject.merging(incomingObject) { _, new in new }
        guard let data = try? JSONSerialization.data(withJSONObject: merged) else {
            return incoming
        }
        return data
    }

    // MARK: - Lecture

    /// `nil` = la charge ne se lit pas comme un objet JSON. Les clés voyagent en
    /// `Set<String>` et l'objet reste privé : un `[String: Any]` rendu publique
    /// ne traverserait aucune frontière d'isolation.
    private static func keys(of data: Data?) -> Set<String>? {
        guard let data, let object = object(of: data) else { return nil }
        return Set(object.keys)
    }

    private static func object(of data: Data) -> [String: Any]? {
        try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }
}
