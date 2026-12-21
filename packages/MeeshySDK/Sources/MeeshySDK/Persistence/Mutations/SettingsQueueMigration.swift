import Foundation
import os

/// Une ligne telle que `SettingsActionQueue` la gravait — lecture SEULE.
///
/// La file est partie avec #24933 ; son FICHIER, lui, survit sur les appareils
/// qui ont enregistré un profil hors ligne sous une version antérieure. Ce type
/// existe pour le relire, et pour rien d'autre : rien ne l'écrit.
public struct PersistedSettingsAction: Codable, Sendable, Equatable {
    public let id: String
    public let endpoint: String
    public let httpMethod: String
    public let payload: Data
    public let createdAt: Date

    public init(id: String, endpoint: String, httpMethod: String, payload: Data, createdAt: Date) {
        self.id = id
        self.endpoint = endpoint
        self.httpMethod = httpMethod
        self.payload = payload
        self.createdAt = createdAt
    }
}

/// **Les éditions de profil gravées par les versions antérieures entrent dans
/// la file unique, ou elles restent sur le disque — jamais jetées en silence**
/// (#24933).
///
/// Deux files durables tenaient la même promesse : l'`OfflineQueue` typée, et
/// `SettingsActionQueue`, qui persistait une ADRESSE et un VERBE en chaîne.
/// Réunir les deux laisse une question que seul le code de migration peut
/// régler : que deviennent les lignes déjà écrites ?
///
/// La réponse est en deux temps, et la seconde moitié est celle qui compte :
///
/// 1. une ligne qu'on RECONNAÎT — un `PATCH` vers la route du profil, la seule
///    qu'un site de production ait jamais enfilée — se traduit en
///    `UpdateProfilePayload`, avec son corps verbatim. Elle part alors comme
///    une édition faite aujourd'hui : pastille de synchro, budget de rejeu,
///    coalescence avec la suivante ;
/// 2. une ligne qu'on ne reconnaît pas RESTE sur le disque. Elle n'est ni
///    rejouée ni jetée : le fichier n'est effacé que lorsqu'il ne contient plus
///    rien d'inconnu, si bien qu'une version future qui saura la lire la
///    trouvera encore. C'est la lecture fail-closed de « les lignes déjà
///    gravées doivent partir, jamais jetées en silence » : on ne peut pas
///    prouver qu'une adresse inconnue est sans effet, donc on ne la perd pas.
///
/// La traduction est PURE (`plan(for:)`) et le disque est à côté : un témoin
/// éprouve la règle sans conteneur d'application.
public enum SettingsQueueMigration {

    /// Le nom qu'écrivait `SettingsActionQueue` — il ne change pas, c'est une
    /// adresse sur le disque des appareils déjà livrés.
    public static let fileName = "settings_action_queue.json"

    /// Une ligne reconnue et la charge qu'elle devient. Les DEUX voyagent
    /// ensemble : une charge que la file refuse doit rester gravée, et sans sa
    /// ligne d'origine on ne saurait pas laquelle garder.
    public struct Translated: Sendable, Equatable {
        public let source: PersistedSettingsAction
        public let payload: UpdateProfilePayload
    }

    public struct Plan: Sendable, Equatable {
        /// À enfiler, de la plus ANCIENNE à la plus récente.
        public let translated: [Translated]
        /// À laisser sur le disque, faute de savoir ce qu'elles feraient.
        public let unmigrated: [PersistedSettingsAction]

        public var payloads: [UpdateProfilePayload] { translated.map(\.payload) }
        public var isEmpty: Bool { translated.isEmpty && unmigrated.isEmpty }
    }

    /// Le suffixe de la route du profil. Comparé sur le CHEMIN seul : la file
    /// gravait ce que `legacyPath(for: UsersEndpoint.me)` rendait, et ce
    /// préfixe a déjà changé une fois.
    ///
    /// `/users/me/avatar` et `/guest-sessions/me` ne s'y reconnaissent pas, et
    /// c'est voulu : seule la route que `updateUserProfileSchema` sert accepte
    /// ce corps.
    static let profileRouteSuffix = "/users/me"

    /// Traduction pure. L'ordre d'entrée est celui du fichier — FIFO —, et il
    /// est préservé : deux éditions successives doivent se replier dans leur
    /// chronologie, pas dans l'autre sens.
    public static func plan(for actions: [PersistedSettingsAction]) -> Plan {
        var translated: [Translated] = []
        var unmigrated: [PersistedSettingsAction] = []

        for action in actions {
            guard describesTheProfileRoute(action) else {
                unmigrated.append(action)
                continue
            }
            // Un corps vide n'est pas INCONNU : il ne porte simplement rien. Le
            // garder sur le disque y ferait vivre à jamais un fichier sans
            // contenu, et l'enfiler coûterait un aller-retour pour ne rien
            // écrire.
            guard ProfileFieldsBody.carriesAnEdit(action.payload) else { continue }
            translated.append(
                Translated(
                    source: action,
                    payload: UpdateProfilePayload(
                        clientMutationId: ClientMutationId.generate(),
                        fields: action.payload
                    )
                )
            )
        }

        return Plan(translated: translated, unmigrated: unmigrated)
    }

    /// **Ce qui doit RESTER gravé après une passe de migration** : les lignes
    /// d'adresse inconnue, plus celles dont la file a refusé la charge.
    ///
    /// Rendu par ordre de GRAVURE (`createdAt`) — la file était FIFO, et une
    /// réécriture qui mettrait les refusées après les inconnues inverserait la
    /// chronologie de deux éditions du même champ.
    public static func remaining(after plan: Plan, refusing refused: Set<String>) -> [PersistedSettingsAction] {
        let keep = Set(plan.unmigrated.map(\.id)).union(refused)
        return (plan.translated.map(\.source) + plan.unmigrated)
            .sorted { $0.createdAt < $1.createdAt }
            .filter { keep.contains($0.id) }
    }

    /// Un `PATCH` (ou `PUT`) vers la route du profil, et rien d'autre.
    static func describesTheProfileRoute(_ action: PersistedSettingsAction) -> Bool {
        let verb = action.httpMethod.uppercased()
        guard verb == "PATCH" || verb == "PUT" else { return false }
        let path = action.endpoint
            .components(separatedBy: "?")[0]
            .components(separatedBy: "#")[0]
        let trimmed = path.hasSuffix("/") ? String(path.dropLast()) : path
        return trimmed.hasSuffix(profileRouteSuffix)
    }

    // MARK: - Disque

    static var fileURL: URL {
        MeeshyCacheDirectory.url.appendingPathComponent(fileName)
    }

    /// Les lignes encore gravées. Un fichier absent, illisible ou d'une autre
    /// forme rend une liste vide : il n'y a alors rien à migrer, et un
    /// démarrage ne doit pas s'arrêter là-dessus.
    public static func engravedActions() -> [PersistedSettingsAction] {
        let url = fileURL
        guard FileManager.default.fileExists(atPath: url.path),
              let data = try? Data(contentsOf: url) else { return [] }
        return (try? MeeshyCoders.decoder(.persistence).decode([PersistedSettingsAction].self, from: data)) ?? []
    }

    /// **La fin de session efface ce qui reste gravé** — outbox-02, porté à la
    /// migration.
    ///
    /// Le fichier ne porte ni `userId` ni jeton : une édition composée hors
    /// ligne par le compte A, traduite au démarrage SUIVANT, partirait sous la
    /// session d'alors. La file qui l'écrivait se purgeait à la sortie de
    /// session pour cette exact raison ; son reliquat doit s'y purger aussi,
    /// sans quoi la garde aurait disparu avec la file au lieu de la suivre.
    public static func discardEngravedActions() {
        try? FileManager.default.removeItem(at: fileURL)
    }

    /// Range ce qui reste : rien à garder ⇒ le fichier part ; sinon il est
    /// réécrit avec les seules lignes inconnues, pour qu'un prochain démarrage
    /// les retrouve.
    public static func keepOnDisk(_ remaining: [PersistedSettingsAction]) {
        let logger = MeeshyLog.logger(.settingsactionqueue, subsystem: .legacySDK)
        let url = fileURL
        guard !remaining.isEmpty else {
            try? FileManager.default.removeItem(at: url)
            return
        }
        do {
            let data = try MeeshyCoders.encoder(.persistence).encode(remaining)
            try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            logger.error("\(remaining.count) réglage(s) hors ligne d'une adresse inconnue restent sur le disque, non rejoués")
        } catch {
            logger.error("Réécriture du reliquat de la file des réglages impossible : \(error.localizedDescription, privacy: .public)")
        }
    }
}
