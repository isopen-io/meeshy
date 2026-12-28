import Foundation

// MARK: - Ce que ce binaire sait LIRE, déclaré à chaque requête (#9929, #9223)
//
// La production a des utilisateurs : une passerelle plus récente ne sert une
// forme nouvelle qu'au client qui la DÉCLARE, et les autres continuent de lire
// l'ancienne. `X-Canvas-Caps` et `X-Meeshy-Game-Version` disent un NIVEAU ;
// `X-Meeshy-Capabilities` dit une LISTE de capacités nommées, séparées par
// des virgules — une capacité de plus est un cas de plus ici, jamais un
// en-tête de plus.

/// Une capacité que ce binaire déclare à la passerelle.
public enum ClientCapability: String, CaseIterable, Sendable {
    /// L'étape d'onboarding `age` et `viewerWriteRestriction` dans
    /// `/me/onboarding` (#9927) : la passerelle ne les sert qu'à qui sait les
    /// dessiner.
    case onboardingAge = "onboarding-age"
    /// Le lien de connexion lié à l'appareil (#10872) : ce binaire présente son
    /// secret et sait demander « Se connecter en tant que @x ? ». Sans elle, un
    /// iOS < 1.1.4 garde la connexion directe pendant la transition (#10878) —
    /// les builds de dev et TestFlight qui portent #10872 s'annoncent encore 1.1.3.
    case linkDeviceBinding = "link-device-binding"
    /// L'étape d'onboarding `profile` — avatar et bannière (#17236) : la
    /// passerelle ne la sert dans `/me/onboarding` qu'à qui sait la dessiner.
    case onboardingProfile = "onboarding-profile"
    /// `updatedAt` sur la ligne de `GET /conversations` (#9638) : le filigrane serveur de la relecture différentielle.
    /// Ce binaire fusionne le delta dans la liste relue APRÈS la réponse (`ConversationSyncEngine`) ; la passerelle
    /// tait le champ aux clients qui ne l'annoncent pas.
    case listDelta = "list-delta"
    /// Les personnes réduites à `{ id, identityVersion }` dans `GET /conversations` (#23242, #23276). Ce n'est pas
    /// une capacité du BINAIRE mais du PROCESSUS qui sait les compléter : l'app la lève au lancement
    /// (`ClientCapabilities.setEnabled`), l'extension de notification, qui n'a ni cache de personnes ni résolveur,
    /// ne la lève jamais.
    case identityRef = "identity-ref"
    /// Les personnes réduites des pages de messages REST (#23294, #23301).
    case identityRefMessages = "identity-ref-messages"
    /// Les personnes réduites du fil : posts, stories, statuts, réels et leurs aperçus de commentaires (#23294, #23301).
    case identityRefFeed = "identity-ref-feed"
    /// Les personnes réduites des listes de commentaires et de réponses (#23294, #23301).
    case identityRefComments = "identity-ref-comments"
    /// La fenêtre de messages revalidée sans ses accusés (#19049, #26651) : la passerelle rend 304 quand eux seuls ont
    /// bougé. Seule la lecture qui tient ces accusés par la socket la porte (`HeldMessageWindows`).
    case liveReceipts = "live-receipts"

    /// Une capacité que le processus doit lever lui-même, au lieu que tout binaire la déclare.
    public var isPerProcess: Bool { self == .identityRef || (isScopedToItsReads && self != .liveReceipts) }

    /// Une capacité de SURFACE (#23301) : elle ne part qu'avec les lectures qui savent
    /// compléter ce qu'elle retire (`ClientCapabilities.announcing`). Une autre lecture de la même route, qui ne la
    /// complète pas, reçoit la charge entière d'avant.
    public var isScopedToItsReads: Bool {
        self == .identityRefMessages || self == .identityRefFeed || self == .identityRefComments || self == .liveReceipts
    }
}

public enum ClientCapabilities {
    public static let headerName = "X-Meeshy-Capabilities"

    /// Les capacités de tout processus de ce binaire (app et extensions), dans l'ordre de leur déclaration.
    public static let declared: [ClientCapability] = ClientCapability.allCases.filter { !$0.isPerProcess }

    private static let enabled = Locked<[ClientCapability]>([])

    /// Les capacités que la tâche en cours tait, le temps d'une relecture (`withholding`).
    @TaskLocal private static var withheld: Set<ClientCapability> = []

    /// Les capacités de surface que la tâche en cours porte, le temps d'une lecture (`announcing`).
    @TaskLocal private static var scoped: Set<ClientCapability> = []

    /// Ce que CE processus annonce : les capacités du binaire, puis celles qu'il a levées — une capacité de surface
    /// seulement dans la lecture qui la porte —, moins celles que la tâche en cours tait.
    public static var announced: [ClientCapability] {
        (declared + enabled.read { $0 }).filter { capability in
            !withheld.contains(capability) && (!capability.isScopedToItsReads || scoped.contains(capability))
        }
    }

    /// Exécute `operation` en annonçant `capability` si le processus l'a levée (#23301) : seules les lectures qui
    /// complètent les personnes réduites de leur surface passent par ici.
    public static func announcing<T>(
        _ capability: ClientCapability,
        isolation: isolated (any Actor)? = #isolation,
        _ operation: () async throws -> T
    ) async rethrows -> T {
        try await $scoped.withValue(scoped.union([capability])) { try await operation() }
    }

    /// Exécute `operation` sans annoncer `capability` : ses requêtes reçoivent la forme d'avant la capacité
    /// (#23296 — relire une page de conversations entière quand les identités ne se résolvent pas).
    public static func withholding<T>(
        _ capability: ClientCapability,
        isolation: isolated (any Actor)? = #isolation,
        _ operation: () async throws -> T
    ) async rethrows -> T {
        try await $withheld.withValue(withheld.union([capability])) { try await operation() }
    }

    /// Lève une capacité de processus (#23276). Idempotent ; `false` la retire, c'est l'interrupteur du drapeau.
    public static func setEnabled(_ capability: ClientCapability, _ isEnabled: Bool) {
        guard capability.isPerProcess else { return }
        enabled.mutate { current in
            current.removeAll { $0 == capability }
            if isEnabled { current.append(capability) }
        }
    }

    public static func headerValue(_ capabilities: [ClientCapability] = announced) -> String {
        capabilities.map(\.rawValue).joined(separator: ",")
    }
}
