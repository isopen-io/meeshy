import SwiftUI
import MeeshySDK

// MARK: - La vue des Instants, rangée par donnée (#23220)

extension StickerInstantTab {
    /// Le nom de l'onglet. `.module` est isolé au `MainActor` (SE-0466).
    @MainActor
    public var title: String {
        switch self {
        case .heure: String(localized: "sticker.instants.tab.heure", defaultValue: "Heure", bundle: .module)
        case .date: String(localized: "sticker.instants.tab.date", defaultValue: "Date", bundle: .module)
        case .lieu: String(localized: "sticker.instants.tab.lieu", defaultValue: "Lieu", bundle: .module)
        case .distance: String(localized: "sticker.instants.tab.distance", defaultValue: "Distance", bundle: .module)
        case .meteo: String(localized: "sticker.instants.tab.meteo", defaultValue: "Météo", bundle: .module)
        case .niveau: String(localized: "sticker.instants.tab.niveau", defaultValue: "Niveau", bundle: .module)
        case .texte: String(localized: "sticker.instants.tab.texte", defaultValue: "Message", bundle: .module)
        }
    }

    /// Le glyphe : celui du champ qui porte l'onglet dans la bande.
    public var symbolName: String {
        switch self {
        case .heure: StickerInstantFieldsBand.symbol(.heure)
        case .date: StickerInstantFieldsBand.symbol(.date)
        case .lieu: StickerInstantFieldsBand.symbol(.lieu)
        case .distance: StickerInstantFieldsBand.symbol(.distance)
        case .meteo: StickerInstantFieldsBand.symbol(.meteo)
        case .niveau: StickerInstantFieldsBand.symbol(.batterie)
        case .texte: StickerInstantFieldsBand.symbol(.texte)
        }
    }

    /// La puce de l'onglet, pour la rangée de la vue ou celle du panneau.
    @MainActor
    public var chip: MeeshyChip<String> {
        MeeshyChip(id: rawValue, title: title, systemImage: symbolName,
                   accessibilityIdentifier: "sticker.instants.tab.\(rawValue)")
    }

    @MainActor
    public static var rowLabel: String {
        String(localized: "sticker.instants.tabs.label", defaultValue: "Données des Instants", bundle: .module)
    }
}

extension MeeSlot {
    /// La donnée que cet emplacement écrit.
    nonisolated public var instantDatum: StickerInstantData {
        switch self {
        case .message: .texte
        case .place: .lieu
        case .time: .heure
        case .weather: .meteo
        }
    }
}

extension MeeInstant {
    /// Ce qu'un Instant de Mee attend : l'onglet de sa famille, et ses emplacements.
    nonisolated public var instantOffer: StickerInstantOffer {
        let tab: StickerInstantTab = switch kind {
        case .message: .texte
        case .moment: .heure
        case .lieu: .lieu
        case .meteo: .meteo
        }
        return StickerInstantOffer(tab: tab, fields: slots.map(\.instantDatum))
    }
}

extension StickerPaletteTab {
    /// Ce qu'attend une famille de construction vivante (`StickerFlatChip.livingFamilies`) : le texte dessiné
    /// écrit le message, l'heure sa date, le lieu son nom ; `nil` pour une décoration figée.
    nonisolated public var instantOffer: StickerInstantOffer? {
        switch self {
        case .text: StickerInstantOffer(tab: .texte, fields: [.texte])
        case .time: StickerInstantOffer(tab: .heure, fields: [.heure, .date])
        case .place: StickerInstantOffer(tab: .lieu, fields: [.lieu])
        case .weather: StickerInstantOffer(tab: .meteo, fields: [])
        default: nil
        }
    }
}

extension StickerShelfItem {
    /// Ce qu'attend l'élément s'il est un Instant ; `nil` sinon.
    nonisolated public var instantOffer: StickerInstantOffer? {
        switch self {
        case .meeInstant(let instant): instant.instantOffer
        case .vivant(let vivant): vivant.instantOffer
        case .live(let item): item.instantOffer
        case .catalogue(let entry): entry.instantOffer
        case .catalogueInstant(let entry, let instant): instant.instantOffer(datum: entry.instantDatum)
        case .mee, .pack, .library, .packRef: nil
        }
    }
}

extension StickerInstantTabs {
    /// Ce que la vue des Instants range : les Instants des éléments, puis les familles vivantes servies.
    nonisolated public static func offers(_ items: [StickerShelfItem], families: [StickerPaletteTab]) -> [StickerInstantOffer] {
        items.compactMap(\.instantOffer) + families.compactMap(\.instantOffer)
    }

    /// Les Instants d'un onglet, dans leur ordre.
    nonisolated public static func items(of tab: StickerInstantTab, in items: [StickerShelfItem]) -> [StickerShelfItem] {
        items.filter { $0.instantOffer?.tab == tab }
    }

    /// Les familles vivantes d'un onglet.
    nonisolated public static func families(of tab: StickerInstantTab, in families: [StickerPaletteTab]) -> [StickerPaletteTab] {
        families.filter { $0.instantOffer?.tab == tab }
    }
}

/// **Ce que la vue des Instants montre** : ses onglets, celui qui est ouvert, les champs de sa bande, ses
/// Instants et ses familles vivantes. Une loi PURE, que le panneau du composer partage.
nonisolated public struct StickerInstantsListing: Equatable, Sendable {
    public let tabs: [StickerInstantTab]
    public let tab: StickerInstantTab?
    public let fields: [StickerInstantData]
    public let items: [StickerShelfItem]
    public let families: [StickerPaletteTab]

    public init(items: [StickerShelfItem], families: [StickerPaletteTab], chosen: StickerInstantTab?) {
        let offers = StickerInstantTabs.offers(items, families: families)
        tabs = StickerInstantTabs.offered(offers)
        tab = StickerInstantTabs.resolved(chosen, among: tabs)
        fields = tab.map { StickerInstantTabs.fields(of: $0, among: offers) } ?? []
        self.items = tab.map { StickerInstantTabs.items(of: $0, in: items) } ?? []
        self.families = tab.map { StickerInstantTabs.families(of: $0, in: families) } ?? []
    }
}

/// **La page d'un onglet** : sa rangée d'onglets quand l'hôte n'en dessine pas, la bande de SES champs,
/// préremplis et modifiables, puis ses Instants, redessinés avec ces valeurs.
struct StickerInstantsPage<Band: View, Grid: View>: View {
    let page: StickerInstantsListing
    let drawsTabRow: Bool
    let onTab: (StickerInstantTab) -> Void
    let band: Band
    @ViewBuilder let grid: () -> Grid

    var body: some View {
        if let tab = page.tab {
            if drawsTabRow {
                MeeshyChipRow(page.tabs.map(\.chip), selection: [tab.rawValue], label: StickerInstantTab.rowLabel,
                              surface: .theme) { _, tapped in
                    StickerInstantTab(rawValue: tapped).map(onTab)
                }
                .padding(.bottom, MeeshySpacing.sm)
            }
            band
            grid()
        }
    }
}

extension StickerCatalogueInstant {
    /// Ce qu'attend un dessin du catalogue qui écrit sa donnée : l'onglet de sa
    /// donnée principale, et les champs de ses emplacements (#23591).
    nonisolated public func instantOffer(datum: StickerInstantData?) -> StickerInstantOffer {
        let fields = slots.compactMap { StickerInstantData(rawValue: $0.datum) }
        return StickerInstantOffer(tab: (datum ?? fields.first ?? .texte).instantTab, fields: fields)
    }
}
