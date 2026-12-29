import SwiftUI
import Combine
import CoreLocation
import MeeshySDK
import MeeshyUI
import os

enum Route: Hashable {
    case conversation(Conversation)
    case settings
    case profile
    /// People hub. The associated value picks the tab it opens on — the
    /// floating menu ladder lands on `.calls` (call journal), deep links and
    /// the iPad panel keep the directory default. `circle` : le niveau sur lequel
    /// « Mes cercles » s'ouvre quand une pastille de ma fiche y mène (#18685) ;
    /// `nil` = l'écran s'ouvre en haut, comme avant.
    case contacts(PeopleTab = PeopleTab.contacts, circle: RelationLevel? = nil)
    case peopleDiscovery(DiscoveryTab = .discover)
    /// Découverte de publications par PROXIMITÉ —
    /// carte de densité, carte à pins, liste.
    ///
    /// `initialCoordinate` est le point de départ quand l'écran est ouvert
    /// depuis un lieu DÉJÀ visible (« Voir près d'ici » sur un badge de
    /// position). Il est indépendant de l'opt-in de découvrabilité : c'est un
    /// raccourci de navigation vers une coordonnée publique, pas une
    /// autorisation. `nil` = l'écran part de la position de l'appareil.
    ///
    /// Conséquence testée : avec une coordonnée fournie, l'écran ne demande
    /// JAMAIS l'autorisation de localisation — il fonctionne permission
    /// refusée.
    case nearbyDiscovery(initialCoordinate: RouteCoordinate? = nil)
    case communityList
    /// `viaLink` : ouverte depuis l'adresse partagée de la communauté (#20332).
    case communityDetail(String, viaLink: Bool = false)
    case communityCreate
    case communitySettings(Community)
    case communityMembers(String)
    case communityInvite(String)
    case notifications
    case userStats
    /// Le tableau de bord des streaks & badges (#5698) — niveau, série,
    /// badges par axe, succès ; la cible des quatre notifications de
    /// réengagement (`badge_earned`, `streak_milestone`, `level_up`,
    /// `achievement_unlocked`).
    case progression
    /// UNE section du hub — Badges, Défis ou Succès. Elle était présentée en `.sheet`: une feuille INTERROMPT,
    /// se ferme vers le bas, n'entre pas dans l'historique, et le glissement
    /// depuis le bord gauche n'y fait rien. Poussée dans la pile, elle reçoit
    /// les trois gratuitement — c'est le modèle que servent déjà l'Android et
    /// le web.
    case progressionSection(ProgressionSection)
    /// « Comment ça marche » (#9379) — les huit règles du jeu et les sept cartes
    /// de l'intégration, la page que Mee et Meo rouvrent. `rule` : la règle (1 à 8) à
    /// laquelle la page s'ouvre — « Comment gagner » du héro (#5841) mène à la première. `section` : la section du
    /// carnet où la page s'ouvre — « Comprendre les badges » (#9640) mène à celle des badges. `concept` : l'entrée du
    /// glossaire où la page s'ouvre — « Comment ça marche » de la fiche d'un concept (#18424) mène à la sienne.
    case progressionRules(rule: Int? = nil, section: GameRulesSection? = nil, concept: GameRulesGlossaryKey? = nil)
    /// Le carnet de progression (#9382) — les photos des grands moments, sur
    /// l'appareil.
    case progressionNotebook
    /// Une page de la vague 2 du jeu (#9481) — Ligue, Saison, Vitrine, Atlas, Prestige, Réglages. Poussée dans la
    /// pile comme les autres pages du jeu, jamais présentée en feuille.
    ///
    /// `focus` : la saison ou la semaine de ligue sur laquelle la page s'ouvre — un lien du Jeu (#9947) ; `nil`,
    /// l'en cours.
    case gamePage(GamePage, focus: GamePageFocus? = nil)
    /// La FICHE d'un concept de Progression (#9564) — niveau, points, Meeshes, gloire… : le deuxième niveau, poussé
    /// au-dessus de la première page. `section` : la section où une entrée extérieure (notification, bandeau du
    /// joueur) pose le regard ; `nil` : la fiche s'ouvre en haut.
    case progressionConcept(ProgressionConcept, section: ProgressionConceptSection? = nil)
    case links
    case affiliate
    case trackingLinks
    case shareLinks
    case communityLinks
    /// « Mes adresses » (#18871) : poussé depuis la face Liens de ma fiche.
    case myAddresses
    case dataExport
    case postDetail(String, FeedPost? = nil, showComments: Bool = false, commentId: String? = nil, parentCommentId: String? = nil)
    case hashtagResults(tag: String)
    case bookmarks
    case starredMessages
    case friendRequests
    /// Phase G — destination for story-related notifications. The screen
    /// resolves the underlying story (cache-first, network-revalidate) and
    /// dispatches to the active-story bridge or the expired empty state.
    /// `intent` decides which surface (.comments / .reactions) the user
    /// should land on; `context` carries the snapshot needed to render the
    /// expired state (actor, trigger, occurredAt) without a fresh fetch.
    case storyNotificationTarget(
        storyId: String,
        intent: StoryIntent,
        context: StoryNotificationContext,
        commentId: String?,
        parentCommentId: String?
    )
    /// La page plein écran d'une humeur reçue (#10814) : bannière et avatar de
    /// l'auteur, texte décoré, pluie de son emoji, et un champ qui répond en
    /// privé. Ouverte par la notification « nouvelle humeur ».
    case moodSpotlight(statusId: String)
}

extension Route {
    var isHub: Bool {
        switch self {
        case .profile, .settings, .communityList, .contacts, .peopleDiscovery, .links, .notifications:
            return true
        default:
            return false
        }
    }

    var displayTitle: String {
        switch self {
        case .conversation(let conv):
            return conv.name
        case .settings:
            return String(localized: "route.title.settings", defaultValue: "Paramètres", bundle: .main)
        case .profile:
            return String(localized: "route.title.profile", defaultValue: "Profil", bundle: .main)
        case .contacts(let tab, _):
            return tab.title
        case .peopleDiscovery:
            return String(localized: "friends.title", defaultValue: "Amis", bundle: .main)
        case .nearbyDiscovery:
            return String(localized: "route.title.nearby", defaultValue: "À proximité", bundle: .main)
        case .communityList:
            return String(localized: "route.title.communities", defaultValue: "Communautés", bundle: .main)
        case .communityDetail:
            return String(localized: "route.title.community", defaultValue: "Communauté", bundle: .main)
        case .communityCreate:
            return String(localized: "route.title.community_create", defaultValue: "Nouvelle communauté", bundle: .main)
        case .communitySettings:
            return String(localized: "route.title.community_settings", defaultValue: "Paramètres de la communauté", bundle: .main)
        case .communityMembers:
            return String(localized: "route.title.members", defaultValue: "Membres", bundle: .main)
        case .communityInvite:
            return String(localized: "route.title.invite", defaultValue: "Inviter", bundle: .main)
        case .notifications:
            return String(localized: "route.title.notifications", defaultValue: "Notifications", bundle: .main)
        case .userStats:
            return String(localized: "route.title.stats", defaultValue: "Statistiques", bundle: .main)
        case .progression:
            return String(localized: "route.title.progression", defaultValue: "Ma Légende", bundle: .main)
        case .progressionSection(let section):
            // Le titre de la PAGE, pas celui du hub : c'est lui que la barre
            // de navigation d'iPad affiche et que VoiceOver annonce à
            // l'arrivée. Les trois libellés vivent déjà dans le catalogue de
            // l'écran — les recopier ici en ferait des jumeaux qui divergent.
            switch section {
            case .badges: return ProgressionCopy.badgesTitle
            case .defis: return AchievementCopy.sectionsHeader
            case .succes: return ProgressionCopy.achievementsTitle
            }
        case .progressionRules:
            return String(localized: "game.rules.page_title", defaultValue: "Comment ça marche", bundle: .main)
        case .progressionNotebook:
            return String(localized: "game.notebook.page_title", defaultValue: "La Chronique", bundle: .main)
        case .gamePage(let page, _):
            return page.title
        case .progressionConcept(let concept, _):
            return ConceptText.name(concept)
        case .links:
            return String(localized: "route.title.links", defaultValue: "Liens", bundle: .main)
        case .affiliate:
            return String(localized: "route.title.affiliate", defaultValue: "Parrainage", bundle: .main)
        case .trackingLinks:
            return String(localized: "route.title.tracking_links", defaultValue: "Liens de suivi", bundle: .main)
        case .shareLinks:
            return String(localized: "route.title.share_links", defaultValue: "Liens de partage", bundle: .main)
        case .communityLinks:
            return String(localized: "route.title.community_links", defaultValue: "Liens de communauté", bundle: .main)
        case .myAddresses:
            return ProfileLinksCopy.addressesTitle
        case .dataExport:
            return String(localized: "route.title.data_export", defaultValue: "Export de données", bundle: .main)
        case .postDetail(_, let post, _, _, _):
            return post?.author ?? String(localized: "route.title.post", defaultValue: "Publication", bundle: .main)
        case .hashtagResults(let tag):
            return "#\(tag)"
        case .bookmarks:
            return String(localized: "route.title.bookmarks", defaultValue: "Signets", bundle: .main)
        case .starredMessages:
            return String(localized: "route.title.starred", defaultValue: "Messages favoris", bundle: .main)
        case .friendRequests:
            return String(localized: "route.title.friend_requests", defaultValue: "Demandes d'amis", bundle: .main)
        case .storyNotificationTarget:
            return String(localized: "route.title.story", defaultValue: "Story", bundle: .main)
        case .moodSpotlight:
            return String(localized: "route.title.mood", defaultValue: "Humeur", bundle: .main)
        }
    }
}
