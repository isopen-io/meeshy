import Foundation
import UIKit
import MeeshySDK

// MARK: - Ce que la carte d'une publication montre (#26806)

/// **La face d'une carte de publication posée sur une scène** : la couverture,
/// l'auteur, la description et trois compteurs — vues, j'aime, commentaires.
/// Aucun bouton : la carte n'a qu'un geste, ouvrir la publication.
///
/// Des valeurs, jamais un post : l'app lit la publication avec les droits du
/// lecteur et remplit la face, le SDK la dessine.
public struct SceneContentCardFace {

    public enum State: String, Sendable {
        /// Rien n'est su : la carte tient sa place, neutre.
        case loading
        /// Supprimée, expirée ou hors audience.
        case unavailable
        case ready
    }

    public struct Counts: Equatable, Sendable {
        public let views: Int
        public let likes: Int
        public let comments: Int

        public init(views: Int, likes: Int, comments: Int) {
            self.views = views
            self.likes = likes
            self.comments = comments
        }
    }

    public let state: State
    public let kind: PostType
    public let kindTitle: String
    public let author: String?
    /// La description, déjà servie dans la langue du lecteur.
    public let text: String?
    public let counts: Counts?
    public let cover: UIImage?
    /// **Cette face peut-elle entrer dans une image qui PART ?** Une couverture,
    /// une miniature et une vidéo exportée se téléversent : tout le monde les
    /// voit, sans les droits du lecteur. Seule une publication publique y montre
    /// son contenu ; toute autre y reste neutre.
    public let mayTravel: Bool

    public init(state: State, kind: PostType, kindTitle: String, author: String? = nil, text: String? = nil,
                counts: Counts? = nil, cover: UIImage? = nil, mayTravel: Bool = false) {
        self.state = state
        self.kind = kind
        self.kindTitle = kindTitle
        self.author = author
        self.text = text
        self.counts = counts
        self.cover = cover
        self.mayTravel = mayTravel
    }

    /// La face d'une publication lue par le lecteur.
    public init(card: ContentCard, kindTitle: String, cover: UIImage?) {
        self.init(state: .ready, kind: card.kind, kindTitle: kindTitle, author: card.author.name,
                  text: [card.moodEmoji, card.text].compactMap { $0 }.joined(separator: " "),
                  counts: Counts(views: card.stats.views, likes: card.stats.likes, comments: card.stats.comments),
                  cover: cover, mayTravel: card.isPublicAudience)
    }

    /// La face sans rien de la publication : son type, et rien d'autre.
    @MainActor
    public static func neutral(_ ref: SceneContentRef) -> SceneContentCardFace {
        SceneContentCardFace(state: .loading, kind: ref.type, kindTitle: SceneContentCards.title(of: ref.type))
    }

    /// Ce qui fait DIFFÉRER deux dessins — la couverture par son identité.
    var renderKey: String {
        let numbers = counts.map { "\($0.views)/\($0.likes)/\($0.comments)" } ?? ""
        let image = cover.map { "\(ObjectIdentifier($0).hashValue)" } ?? ""
        return [state.rawValue, kind.rawValue, kindTitle, author ?? "", text ?? "", numbers, image,
                Locale.current.identifier].joined(separator: "\u{1F}")
    }
}

// MARK: - Qui lit la publication

/// **Ce que l'app sait d'une publication citée.** Le SDK n'a ni magasin de
/// cartes, ni réseau, ni politique de fraîcheur : il demande.
@MainActor
public protocol SceneContentCardProviding: AnyObject {
    /// Le mot que l'app emploie pour ce type.
    func title(of kind: PostType) -> String
    /// Ce que l'appareil sait déjà ; jamais d'appel réseau.
    func remembered(_ ref: SceneContentRef) -> SceneContentCardFace?
    /// Relit la publication et rend chaque face meilleure que la précédente :
    /// le texte d'abord, la couverture dès qu'elle est là.
    func refresh(_ ref: SceneContentRef, show: @escaping @MainActor (SceneContentCardFace) -> Void) async
    /// Ce qu'une adresse annonce : la publication qu'elle ouvre — un lien
    /// suivi compris —, sinon le titre de sa page.
    func facts(about url: URL) async -> SceneLinkFacts
}

/// Le point de branchement, posé une fois au lancement de l'app. Sans
/// fournisseur (extension, test), la carte reste neutre.
@MainActor
public enum SceneContentCards {
    public static var provider: (any SceneContentCardProviding)?

    static func title(of kind: PostType) -> String {
        provider?.title(of: kind) ?? kind.displayName
    }
}
