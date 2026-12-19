import Foundation
import Combine
import CoreLocation
import MeeshySDK
import os

// MARK: - Les trois lectures d'un même jeu de résultats

/// Densité, pins, liste — la bascule de la spec §4.
///
/// Ce n'est pas un filtre : les trois montrent le MÊME rayon autour du MÊME
/// point. Ce qui change est la granularité de lecture — une chaleur par zone,
/// un point par publication, une rangée par publication.
enum NearbyDiscoveryMode: String, CaseIterable, Sendable {
    case density
    case pins
    case list
    /// **La chaleur par POPULARITÉ** — dans la section
    /// Discover, chauffe les points selon les vues et impressions des
    /// publications, distincte de la densité (« le plus de posts »).
    case popular
}

/// **Les deux SECTIONS de l'écran (switch du haut).**
/// `nearby` = autour de moi (Densité · Points · Liste) ; `discover` = la
/// plateforme (Densité · Populaire), réservée au staff (`NearbyDiscoverAccess`).
enum NearbyDiscoverySection: String, CaseIterable, Sendable {
    case nearby
    case discover

    /// Les sous-modes offerts par la section — l'ordre est celui du picker.
    var modes: [NearbyDiscoveryMode] {
        switch self {
        case .nearby: return [.density, .pins, .list]
        case .discover: return [.density, .popular]
        }
    }
}

// MARK: - Qui peut voir Discover

/// Le staff de la plateforme, et lui seul : modérateurs, admins, bigboss.
/// Même famille que l'ancien `ConversationView.isCurrentUserAdminOrMod` (retiré, #11214), mais le rôle
/// de CONVERSATION n'y entre pas — Discover est une vue de plateforme.
///
/// `nonisolated` sur le TYPE : la cible app compile sous
/// `SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor`, le bundle de tests sous
/// `nonisolated`.
nonisolated enum NearbyDiscoverAccess {
    static func isAllowed(role: String?) -> Bool {
        PlatformRole(raw: role)?.isPrivileged ?? false
    }
}

// MARK: - Pourquoi c'est vide

/// **La raison pour laquelle il n'y a rien à voir — jamais un `[]` nu.**
///
/// `Post.geoPoint` est nul pour toute publication antérieure au consentement,
/// et la spec exclut toute rétro-indexation : « aucun résultat » sera donc le
/// cas NORMAL pendant les premières semaines. Un utilisateur qui voit une
/// carte vide sans explication conclut que l'écran est cassé — c'est
/// exactement le défaut que ce chantier existe pour éviter.
///
/// Les six cas sont DISJOINTS et se lèvent par des gestes différents : ouvrir
/// les Réglages, attendre un relevé, se reconnecter, se connecter à un compte,
/// réessayer, élargir le rayon. Les fondre en un seul état rendrait chacune de
/// ces actions impossible à proposer.
enum NearbyEmptyReason: Equatable, Sendable {
    /// Permission refusée ou restreinte. Se lève dans les Réglages système.
    case locationDenied
    /// Permission accordée (ou pas encore demandée) mais aucun relevé. Se lève
    /// en attendant, ou en déplaçant la carte à la main.
    case awaitingLocation
    /// Aucun réseau ET aucun cache. Se lève à la reconnexion.
    case offline
    /// Les deux routes exigent un compte : un visiteur entré par lien reçoit
    /// 401. Cause d'écran vide que la spec §5 n'énumère pas et qu'il faut
    /// quand même savoir dire.
    case signInRequired
    /// Le serveur n'a pas pu répondre : 500, 400, corps illisible. Se lève en
    /// réessayant.
    ///
    /// **Sans ce cas, un échec serveur s'habillait en « aucun résultat dans ce
    /// rayon »** et envoyait l'utilisateur élargir un rayon qui n'y était pour
    /// rien — le « repli trompeur » que la spec §5 interdit nommément, et que
    /// l'énumération existe précisément pour éviter.
    case serviceUnavailable
    /// Le serveur a répondu, et il n'y a rien. Se lève en élargissant le
    /// rayon — ou pas du tout, tant que personne n'a publié de contenu
    /// découvrable ici.
    case noneInRadius
    /// Mode Discover : aucune publication du fil ne porte de lieu. Ne dépend
    /// ni de la position, ni du réseau — seulement du cache du fil. Se lève en
    /// relisant.
    case nothingOnTheMap
}

// MARK: - Où planter un pin

/// Une publication et le point où il est HONNÊTE de la dessiner.
///
/// Le point n'est pas celui du badge : c'est `Post.geoPoint`, la coordonnée
/// que l'auteur a consenti à rendre trouvable, déjà quantifiée au grain de
/// `precision`. `precision` accompagne le point pour que la carte puisse le
/// CERNER — un point quantifié à 1° dessiné nu se lit comme une adresse.
///
/// `precision` est `nil` sur le seul chemin où le grain est inconnu : une
/// publication servie depuis le CACHE, dont on ne retient que le badge public
/// déjà affiché sur la publication elle-même. Aucun cercle n'est alors dessiné
/// — on ne prétend pas connaître une zone qu'on n'a pas.
struct NearbyMapPin: Identifiable {
    let post: FeedPost
    let latitude: Double
    let longitude: Double
    let precision: DiscoverabilityPrecision?
    /// La VILLE d'origine quand le point vient d'elle (`geoSource == ORIGIN`, spec « ville des publications » § 1) :
    /// le pin se lit alors comme une zone nommée, son halo CITY disant « quelque part dans cette ville ».
    var originCity: String? = nil

    var id: String { post.id }

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }

    /// Le point consenti SANS la publication : ce que le ViewModel retient
    /// d'une réponse réseau, indépendamment de la liste affichée.
    struct Placement: Equatable {
        let latitude: Double
        let longitude: Double
        let precision: DiscoverabilityPrecision?
        var originCity: String? = nil
    }
}
