import Foundation
import MeeshySDK

/// **Ce qu'une entrée de la pastille DIT, en une famille** (#25336).
///
/// La pastille est le SEUL porteur des signaux d'état dynamiques à l'écran : la
/// frappe, la connexion, les envois, les annonces des proches, l'acte du Jeu.
/// Chaque entrée appartient à une famille, et c'est la famille — jamais
/// l'entrée — que l'utilisateur règle.
nonisolated enum SyncPillCategory: String, CaseIterable, Codable, Sendable {
    /// Quelqu'un écrit dans une conversation non ouverte. Seule famille rendue en
    /// grande taille (`SyncPillMetrics.typing`).
    case typing
    /// Hors ligne, connexion, reconnexion, « En ligne », synchronisation.
    case connection
    /// Un envoi en cours (message, média, publication).
    case outbox
    /// Un envoi qui a renoncé et attend un geste (réessayer, annuler). Jamais
    /// masqué : le taire laisserait une publication perdue sans le dire.
    case outboxFailure
    /// L'annonce d'un proche : batterie, appel en cours, sommeil, heure locale,
    /// disponibilité aux appels, téléphone injoignable ou de nouveau joignable,
    /// position.
    case closeOnes
    /// L'acte du Jeu qui avance après un envoi (« Acte II · 3 sur 5 »).
    case game
    /// Une alerte de sécurité d'un proche : chute, malaise, inactivité. Jamais
    /// masquée, toujours en tête de rotation.
    case safety

    /// Les familles qu'un réglage peut faire taire. `outboxFailure` et `safety`
    /// n'en sont pas : elles demandent une réaction.
    var isSilenceable: Bool {
        switch self {
        case .typing, .connection, .outbox, .closeOnes, .game: true
        case .outboxFailure, .safety: false
        }
    }

    /// Une alerte passe devant tout le reste dans la rotation.
    var leadsRotation: Bool { self == .safety }
}

/// **Où l'on écrit**, du point de vue de l'utilisateur qui lit la pastille.
nonisolated enum SyncPillTypingDestination: String, CaseIterable, Codable, Sendable {
    /// Une conversation à deux : l'Inbox.
    case direct
    /// Un groupe privé.
    case group
    /// Une conversation ouverte : communauté, canal, conversation publique ou
    /// globale, diffusion.
    case community

    /// La destination d'une conversation par son type. Un type inconnu (la
    /// conversation n'est pas encore dans la liste) se lit comme un groupe : en
    /// cas de doute, la pastille se tait plutôt que de polluer.
    static func of(_ type: MeeshyConversation.ConversationType?) -> SyncPillTypingDestination {
        switch type {
        case .direct, .bot: .direct
        case .group, .none: .group
        case .`public`, .global, .community, .channel, .broadcast: .community
        }
    }
}

/// **Ce que l'utilisateur a choisi de voir dans la pastille** (#25336). Un
/// réglage LOCAL à l'appareil : il ne change que l'affichage, rien de ce que le
/// serveur envoie ni de ce que les autres voient.
nonisolated struct SyncPillPreferences: Codable, Equatable, Sendable {
    var showsConnection: Bool
    var showsOutbox: Bool
    var showsCloseOnes: Bool
    var showsGame: Bool
    var typingInDirect: Bool
    var typingInGroups: Bool
    var typingInCommunities: Bool

    /// Les défauts disent l'essentiel sans bruit : la frappe ne s'annonce que
    /// dans l'Inbox, où elle concerne l'utilisateur seul.
    static let defaults = SyncPillPreferences(
        showsConnection: true,
        showsOutbox: true,
        showsCloseOnes: true,
        showsGame: true,
        typingInDirect: true,
        typingInGroups: false,
        typingInCommunities: false
    )

    func shows(_ category: SyncPillCategory) -> Bool {
        switch category {
        case .typing: typingInDirect || typingInGroups || typingInCommunities
        case .connection: showsConnection
        case .outbox: showsOutbox
        case .closeOnes: showsCloseOnes
        case .game: showsGame
        case .outboxFailure, .safety: true
        }
    }

    func showsTyping(in destination: SyncPillTypingDestination) -> Bool {
        switch destination {
        case .direct: typingInDirect
        case .group: typingInGroups
        case .community: typingInCommunities
        }
    }

    /// Un champ ajouté plus tard prend son défaut quand il manque à une charge
    /// déjà enregistrée : un réglage ancien ne se perd pas.
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let fallback = Self.defaults
        showsConnection = try container.decodeIfPresent(Bool.self, forKey: .showsConnection) ?? fallback.showsConnection
        showsOutbox = try container.decodeIfPresent(Bool.self, forKey: .showsOutbox) ?? fallback.showsOutbox
        showsCloseOnes = try container.decodeIfPresent(Bool.self, forKey: .showsCloseOnes) ?? fallback.showsCloseOnes
        showsGame = try container.decodeIfPresent(Bool.self, forKey: .showsGame) ?? fallback.showsGame
        typingInDirect = try container.decodeIfPresent(Bool.self, forKey: .typingInDirect) ?? fallback.typingInDirect
        typingInGroups = try container.decodeIfPresent(Bool.self, forKey: .typingInGroups) ?? fallback.typingInGroups
        typingInCommunities = try container.decodeIfPresent(Bool.self, forKey: .typingInCommunities) ?? fallback.typingInCommunities
    }

    init(showsConnection: Bool, showsOutbox: Bool, showsCloseOnes: Bool, showsGame: Bool,
         typingInDirect: Bool, typingInGroups: Bool, typingInCommunities: Bool) {
        self.showsConnection = showsConnection
        self.showsOutbox = showsOutbox
        self.showsCloseOnes = showsCloseOnes
        self.showsGame = showsGame
        self.typingInDirect = typingInDirect
        self.typingInGroups = typingInGroups
        self.typingInCommunities = typingInCommunities
    }
}

/// **La loi qui trie les entrées de la pastille** : ce qui se montre selon les
/// réglages, et dans quel ordre. Pure, sans horloge ni SwiftUI.
nonisolated enum SyncPillFilter {
    /// `typingDestinations` : conversation → destination ; une conversation
    /// absente se lit comme un groupe (`SyncPillTypingDestination.of(nil)`).
    static func visible(_ entries: [SyncPillEntry],
                        preferences: SyncPillPreferences,
                        typingDestinations: [String: SyncPillTypingDestination]) -> [SyncPillEntry] {
        let kept = entries.filter { entry in
            guard preferences.shows(entry.category) else { return false }
            guard entry.category == .typing,
                  let conversationId = TypingAnnouncementLaw.conversationId(fromEntryId: entry.id) else { return true }
            let destination = typingDestinations[conversationId] ?? .of(nil)
            return preferences.showsTyping(in: destination)
        }
        return kept.filter { $0.category.leadsRotation } + kept.filter { !$0.category.leadsRotation }
    }
}
