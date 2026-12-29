import Foundation

// MARK: - La carte d'une publication posée sur une scène (#26806)

/// **La publication dont un sticker de lien montre la carte** — un post, un
/// réel, une story ou une humeur, dans une autre scène.
///
/// **Seule l'adresse voyage.** La carte est un lien `link.card` dont l'adresse
/// désigne un contenu Meeshy et qui porte la marque `linkContent`. Auteur,
/// description, couverture et compteurs se lisent chez CHAQUE lecteur, avec ses
/// droits : les écrire dans la scène montrerait une publication privée à qui ne
/// peut pas la voir.
///
/// Miroir de `packages/shared/utils/scene-content-card.ts`, mêmes vecteurs.
/// Fail-closed : une marque inconnue, un autre hôte ou un lien suivi non résolu
/// restent un lien ordinaire.
public struct SceneContentRef: Hashable, Sendable {

    public static let slot = "linkContent"
    public static let templateId = StickerTemplateCatalog.ID.linkCard

    public let postId: String
    public let type: PostType

    public init(postId: String, type: PostType) {
        self.postId = postId
        self.type = type
    }

    /// La publication que ces emplacements désignent, quelle que soit la forme.
    public init?(slots: [String: String]) {
        guard let mark = slots[Self.slot].flatMap(PostType.init(rawValue:)),
              let link = slots[SceneLink.urlSlot],
              case .content(let target)? = ContentLinkTarget.parse(link) else { return nil }
        self.init(postId: target.postId, type: target.type ?? mark)
    }

    /// La publication dont ce sticker montre la carte ; `nil` : un lien ordinaire.
    public init?(templateId: String, slots: [String: String]) {
        guard templateId == Self.templateId else { return nil }
        self.init(slots: slots)
    }

    public init?(sticker: StorySticker) {
        self.init(templateId: sticker.templateId, slots: sticker.slots)
    }

    /// La publication qu'une adresse DIRECTE désigne (`/post/<id>`, `/p/<id>`…).
    /// Un lien suivi (`/l/<jeton>`) n'en dit rien : seul le serveur le résout.
    public init?(link: String) {
        guard case .content(let target)? = ContentLinkTarget.parse(link) else { return nil }
        self.init(postId: target.postId, type: target.type ?? .post)
    }

    public var target: ContentLinkTarget { .content(ContentPathTarget(postId: postId, type: type)) }

    /// Les emplacements d'une carte : trois chaînes, aucune donnée de la publication.
    public func slots(origin: String) -> [String: String] {
        let address = ContentLinkTarget.webURL(origin: origin, type: type, postId: postId)
        return [
            SceneLink.urlSlot: address,
            SceneLink.hostSlot: URL(string: address).map(SceneLink.displayHost(of:)) ?? "",
            Self.slot: type.rawValue,
        ]
    }
}

// MARK: - Ce qu'une adresse posée annonce

/// Ce que l'app sait d'une adresse posée sur une scène : la publication
/// Meeshy qu'elle ouvre, sinon le titre de sa page.
public struct SceneLinkFacts: Equatable, Sendable {
    public let title: String?
    public let publication: SceneContentRef?

    public init(title: String? = nil, publication: SceneContentRef? = nil) {
        self.title = title
        self.publication = publication
    }

    public static let none = SceneLinkFacts()
}

extension SceneLink {

    /// **Les emplacements d'une adresse posée — site unique** du champ Lien, de
    /// l'onglet Texte et de la frappe sur la scène. Une adresse qui ouvre une
    /// publication en pose la carte, sans son titre : il se lit chez le lecteur.
    public static func posedSlots(url: URL, facts: SceneLinkFacts = .none) -> [String: String] {
        guard let publication = facts.publication ?? SceneContentRef(link: url.absoluteString) else {
            return slots(url: url, title: facts.title)
        }
        return publication.slots(origin: "https://" + (url.host ?? "").lowercased())
    }
}

// MARK: - La taille de la carte

/// La taille de la carte, en points de la scène de 1080, pour un sticker à
/// l'échelle 1 (dont le côté vaut `designSide`). Miroir de `SCENE_CONTENT_CARD`.
/// Fixe : la carte ne saute pas quand la publication se charge, et sa cible de
/// toucher est juste avant même la réponse du serveur.
public enum SceneContentCardLayout {
    public static let designSide: Double = 140
    public static let width: Double = 616
    public static let coverHeight: Double = 440
    public static let height: Double = 614
    public static let cornerRadius: Double = 36
    public static let padding: Double = 24
    public static let descriptionFontSize: Double = 30
    public static let descriptionLineHeight: Double = 38
    public static let descriptionLines = 2
    public static let rowGap: Double = 16
    public static let countFontSize: Double = 26
    public static let countLineHeight: Double = 34
}
