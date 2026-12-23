import MeeshySDK

/// **OÙ L'ON EST DANS L'ATELIER** (#25966) — LOI PURE : la facette ouverte, et
/// la dernière de chaque section. Rouvrir une section rend sa dernière facette
/// si la carte l'offre encore, sinon sa première.
nonisolated struct ImagerTrayNavigation: Equatable, Sendable {
    private(set) var facet: ImagerFacet = .first
    private var last: [ImagerSection: ImagerFacet] = [:]

    mutating func open(_ next: ImagerFacet) {
        facet = next
        last[next.section] = next
    }

    mutating func open(_ section: ImagerSection, facts: ImagerFacts) {
        guard section != facet.section else { return }
        guard let offer = ImagerSectionOffer.offered(for: facts).first(where: { $0.section == section }),
              let first = offer.facets.first else { return }
        let remembered = last[section].flatMap { offer.facets.contains($0) ? $0 : nil }
        open(remembered ?? first)
    }

    /// La carte a changé : une facette qu'elle n'offre plus cède sa place.
    mutating func settle(facts: ImagerFacts) {
        let next = facet.settled(for: facts)
        guard next != facet else { return }
        open(next)
    }

    /// La partie que `facet` règle, si la carte la peint — la citation déjà
    /// désignée garde la police.
    static func part(settledBy facet: ImagerFacet, painted: Set<MessageCardPartID>, current: MessageCardPartID?) -> MessageCardPartID? {
        let wanted: [MessageCardPartID]
        switch facet {
        case .palette, .backdrop: return .background
        case .typeface: wanted = current == .quote ? [.quote] : [.reply]
        case .connector: wanted = [.link]
        case .header: wanted = [.header]
        case .mediaPlace, .arrangement, .pick, .clip: wanted = [.media]
        case .sound: wanted = [.media, .transcript]
        case .linkForm, .linkPlace: wanted = [.webLink]
        case .kind: wanted = [.kind]
        case .names: wanted = [.author]
        case .quotedName: wanted = [.quotedAuthor]
        case .models, .decor, .compose, .parts, .signature, .language, .framing, .aspect, .tilt, .scroll: wanted = []
        }
        return wanted.first(where: painted.contains)
    }
}
