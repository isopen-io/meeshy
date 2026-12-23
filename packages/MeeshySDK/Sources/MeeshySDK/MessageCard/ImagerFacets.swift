import Foundation

/// **CE QUE L'ATELIER OFFRE À RÉGLER** (#25964) — LOI PURE à trois miroirs,
/// contrat `docs/product/imager-vue-finale.md`, vecteurs
/// `packages/shared/fixtures/imager/facets.vectors.json`.
///
/// Cinq sections au plus, et seulement celles que la carte PEINTE justifie ;
/// dans une section, les facettes qui ont un effet. Les faits décrivent la
/// carte telle qu'elle se peint, éléments masqués déjà retirés : masquer les
/// médias retire donc la section « Médias » sans règle de plus.
public enum ImagerSection: String, CaseIterable, Codable, Sendable {
    case style, content, media, link, format
}

public enum ImagerFacet: String, CaseIterable, Codable, Sendable {
    case models, palette, backdrop, typeface, connector, decor
    case compose, kind, parts, names, quotedName, signature, language
    case mediaPlace, arrangement, pick, framing, sound, clip
    case linkForm, linkPlace
    case aspect, header, tilt, scroll

    public static let first: ImagerFacet = .models

    public var section: ImagerSection {
        switch self {
        case .models, .palette, .backdrop, .typeface, .connector, .decor: return .style
        case .compose, .kind, .parts, .names, .quotedName, .signature, .language: return .content
        case .mediaPlace, .arrangement, .pick, .framing, .sound, .clip: return .media
        case .linkForm, .linkPlace: return .link
        case .aspect, .header, .tilt, .scroll: return .format
        }
    }

    public func isOffered(for facts: ImagerFacts) -> Bool {
        switch self {
        case .models, .palette, .backdrop, .typeface, .decor, .parts, .names, .aspect, .tilt: return true
        case .connector, .quotedName: return facts.quote
        case .compose: return facts.composes
        case .kind: return facts.publication
        case .signature: return facts.names
        case .language: return facts.languages > 1
        case .mediaPlace: return facts.visuals + facts.audio > 0
        case .arrangement: return facts.visuals > 1 && facts.mediaPlace != .backdrop
        case .pick: return facts.visuals + facts.withdrawn > 1
        case .framing: return facts.framable > 0
        case .sound: return facts.audio > 0
        case .clip: return facts.moving && facts.visuals + facts.audio > 0
        case .linkForm: return facts.link
        case .linkPlace: return facts.link && facts.linkForm != .text
        case .header: return facts.header
        case .scroll: return facts.scrolls
        }
    }

    /// La facette qui reste ouverte quand la carte change : la même, sinon la
    /// première de sa section, sinon les modèles.
    public func settled(for facts: ImagerFacts) -> ImagerFacet {
        if isOffered(for: facts) { return self }
        return ImagerSectionOffer.offered(for: facts).first { $0.section == section }?.facets.first ?? .first
    }

    /// Toucher une partie de la carte ouvre la facette qui la règle.
    public static func touched(_ part: ImagerTouch, facts: ImagerFacts) -> ImagerFacet {
        part.wanted(facts).settled(for: facts)
    }
}

public struct ImagerFacts: Equatable, Sendable {
    public var composes: Bool
    /// La carte montre une publication ou un commentaire : elle a un type à dire.
    public var publication: Bool
    public var quote: Bool
    /// Un titre ou une date est peint.
    public var header: Bool
    public var names: Bool
    /// Les visuels GARDÉS avec la réponse — jamais le média de tête d'un commentaire.
    public var visuals: Int
    /// Les visuels retirés par « Choix » : la facette reste, pour les remettre.
    public var withdrawn: Int
    /// Les visuels recadrés — un sticker s'inscrit en entier et ne se cadre pas.
    public var framable: Int
    public var audio: Int
    public var languages: Int
    /// La sortie choisie s'anime (GIF ou vidéo).
    public var moving: Bool
    /// Le texte défile dans la sortie choisie.
    public var scrolls: Bool
    public var link: Bool
    public var mediaPlace: MessageCardMediaLayout
    public var arrangement: MessageCardMediaArrangement
    public var linkForm: ImagerLinkForm

    public init(composes: Bool = false, publication: Bool = false, quote: Bool = false, header: Bool = false, names: Bool = true,
                visuals: Int = 0, withdrawn: Int = 0, framable: Int = 0, audio: Int = 0, languages: Int = 1,
                moving: Bool = false, scrolls: Bool = false, link: Bool = false,
                mediaPlace: MessageCardMediaLayout = .above,
                arrangement: MessageCardMediaArrangement = .single,
                linkForm: ImagerLinkForm = .default) {
        self.composes = composes
        self.publication = publication
        self.quote = quote
        self.header = header
        self.names = names
        self.visuals = visuals
        self.withdrawn = withdrawn
        self.framable = framable
        self.audio = audio
        self.languages = languages
        self.moving = moving
        self.scrolls = scrolls
        self.link = link
        self.mediaPlace = mediaPlace
        self.arrangement = arrangement
        self.linkForm = linkForm
    }
}

public struct ImagerSectionOffer: Equatable, Sendable {
    public let section: ImagerSection
    public let facets: [ImagerFacet]

    public init(section: ImagerSection, facets: [ImagerFacet]) {
        self.section = section
        self.facets = facets
    }

    /// Les sections de la barre, dans l'ordre — jamais une section vide.
    public static func offered(for facts: ImagerFacts) -> [ImagerSectionOffer] {
        ImagerSection.allCases.compactMap { section in
            let facets = ImagerFacet.allCases.filter { $0.section == section && $0.isOffered(for: facts) }
            return facets.isEmpty ? nil : ImagerSectionOffer(section: section, facets: facets)
        }
    }
}

/// Les parties de la carte qu'un toucher désigne. `connector` est la liaison
/// entre la citation et la réponse ; `link`, l'adresse peinte à part.
public enum ImagerTouch: String, CaseIterable, Sendable {
    case background, header, quote, connector, reply, replies, media, transcript, link, kind, author, quotedAuthor

    func wanted(_ facts: ImagerFacts) -> ImagerFacet {
        switch self {
        case .background: return facts.mediaPlace == .backdrop && facts.framable > 0 ? .framing : .palette
        case .header: return .header
        case .quote, .reply, .replies: return .typeface
        case .connector: return .connector
        case .media: return facts.framable > 0 ? .framing : facts.visuals > 0 ? .mediaPlace : .sound
        case .transcript: return .sound
        case .link: return .linkForm
        case .kind: return .kind
        case .author: return .names
        case .quotedAuthor: return .quotedName
        }
    }
}
