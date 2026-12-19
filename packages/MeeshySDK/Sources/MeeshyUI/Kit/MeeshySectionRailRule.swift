import Foundation

// MARK: - La puce du rail

/// Une puce du rail de sections : « Tout », ou une section de la vue.
/// Planche `docs/product/vues-complexes-vue-finale.md`, lois 2 à 5.
public nonisolated enum MeeshySectionRailItem<Section: Hashable & Sendable>: Hashable, Sendable {
    case all
    case section(Section)

    /// La section que la puce désigne. `nil` pour « Tout ».
    public var section: Section? {
        switch self {
        case .all: return nil
        case .section(let section): return section
        }
    }
}

// MARK: - La loi du rail

/// **Le rail de sections d'une vue complexe** : pure, sans écran. L'hôte donne ses
/// sections NON VIDES dans l'ordre de la liste, la puce qu'il garde, et s'il cherche.
/// Le rail rend les puces à poser, la puce active et les sections à dessiner.
///
/// - Une section vide n'a pas de puce (loi 7) : l'hôte ne la passe pas.
/// - Toujours une puce active (loi 4) : une puce dont la section s'est vidée rend « Tout ».
/// - Moins de trois sections : pas de rail, tout se dessine comme sous « Tout » (loi 15).
/// - Pendant une recherche, le rail sort ; la puce gardée revient quand la recherche
///   s'efface (loi 9).
public nonisolated struct MeeshySectionRail<Section: Hashable & Sendable>: Equatable, Sendable {
    /// En deçà, la vue n'est pas complexe : pas de rail.
    public static var minimumSections: Int { 3 }

    /// Les puces, « Tout » en tête. Vide quand le rail ne se pose pas.
    public let items: [MeeshySectionRailItem<Section>]
    /// La puce active : « Tout » ou une section qui a une puce.
    public let selection: MeeshySectionRailItem<Section>
    /// Les sections à dessiner, dans l'ordre de la liste.
    public let visibleSections: [Section]

    public init(
        filled: [Section],
        requested: MeeshySectionRailItem<Section>,
        isSearching: Bool = false
    ) {
        let sections = Self.unique(filled)
        let posesRail = !isSearching && sections.count >= Self.minimumSections
        let active = Self.settled(requested: requested, sections: sections, posesRail: posesRail)
        let chips: [MeeshySectionRailItem<Section>] = sections.map { MeeshySectionRailItem.section($0) }
        items = posesRail ? [MeeshySectionRailItem.all] + chips : []
        selection = active
        visibleSections = active.section.map { [$0] } ?? sections
    }

    /// Le rail se pose.
    public var showsRail: Bool { !items.isEmpty }

    /// Ce qui n'appartient à aucune section (tuiles, cartes d'en-tête) ne paraît que sous « Tout » (loi 3).
    public var showsAllOnlyContent: Bool { selection == .all }

    /// Dessiner cette section.
    public func shows(_ section: Section) -> Bool {
        visibleSections.contains(section)
    }

    /// La puce que l'hôte doit GARDER : pendant une recherche, celle qu'il avait (elle revient
    /// quand la recherche s'efface) ; sinon la puce active, « Tout » si sa section s'est vidée.
    public static func kept(
        requested: MeeshySectionRailItem<Section>,
        filled: [Section],
        isSearching: Bool
    ) -> MeeshySectionRailItem<Section> {
        guard !isSearching else { return requested }
        return MeeshySectionRail(filled: filled, requested: requested).selection
    }

    // MARK: - Interne

    private static func settled(
        requested: MeeshySectionRailItem<Section>,
        sections: [Section],
        posesRail: Bool
    ) -> MeeshySectionRailItem<Section> {
        guard posesRail, let wanted = requested.section, sections.contains(wanted) else { return .all }
        return requested
    }

    private static func unique(_ sections: [Section]) -> [Section] {
        var seen = Set<Section>()
        return sections.filter { seen.insert($0).inserted }
    }
}
