import Foundation

// MARK: - La vue des Instants, rangée par donnée (#23220)
//
// Miroir de `STICKER_INSTANT_TABS`, `stickerInstantFieldOf`, `stickerInstantTabOf`,
// `stickerInstantCompanionOf` et `STICKER_INSTANT_PLATE_SLOTS`
// (`packages/shared/types/sticker-instant-tabs.ts`), gardé par
// `packages/shared/__tests__/sticker-instant-tabs.test.ts`.

/// **Un onglet de la vue des Instants** : les Instants qui écrivent la même
/// sorte de donnée. Les onglets se dérivent des champs que chaque Instant
/// attend ; un onglet sans Instant n'existe pas.
public enum StickerInstantTab: String, CaseIterable, Hashable, Identifiable, Sendable {
    case heure, date, lieu, distance, meteo, niveau, texte

    public var id: String { rawValue }
}

extension StickerInstantData {
    /// Le champ de la bande qui écrit cette donnée : une donnée sans champ à
    /// elle (événement, jeu, musique…) s'écrit en mots.
    public var field: StickerInstantData {
        Self.fields.contains(self) ? self : .texte
    }

    /// L'onglet où vit un Instant qui écrit cette donnée.
    public var instantTab: StickerInstantTab {
        switch field {
        case .heure, .duree: .heure
        case .date, .saison: .date
        case .lieu: .lieu
        case .distance: .distance
        case .meteo, .temperature: .meteo
        case .pas, .batterie, .appareil: .niveau
        case .texte, .reference: .texte
        default: .texte
        }
    }

    /// Ce que la plaque d'un Instant du catalogue écrit EN PETIT sous sa
    /// valeur : la date sous l'heure, la température sous la météo… Un message
    /// n'en a pas.
    public var plateCompanion: StickerInstantData? {
        switch field {
        case .heure: .date
        case .duree: .heure
        case .date: .heure
        case .saison: .date
        case .meteo: .temperature
        case .temperature: .meteo
        case .lieu: .date
        case .distance: .lieu
        case .pas: .date
        case .batterie: .appareil
        case .appareil: .batterie
        case .texte, .reference: .none
        default: .none
        }
    }
}

/// **Ce qu'un Instant attend** : l'onglet qui le range et les champs qu'il
/// écrit, dans l'ordre de la bande.
public struct StickerInstantOffer: Equatable, Sendable {
    public let tab: StickerInstantTab
    public let fields: [StickerInstantData]

    public init(tab: StickerInstantTab, fields: [StickerInstantData]) {
        self.tab = tab
        self.fields = StickerInstantData.fields.filter(Set(fields.map(\.field)).contains)
    }

    /// Un Instant qui écrit une seule donnée, et son compagnon quand il en a.
    public init(writing datum: StickerInstantData) {
        self.init(tab: datum.instantTab, fields: [datum.field] + [datum.plateCompanion].compactMap { $0 })
    }
}

/// **Les lois PURES de la vue des Instants.**
public enum StickerInstantTabs {
    /// Les onglets servis, dans l'ordre : ceux qui rangent au moins un Instant.
    public static func offered(_ offers: [StickerInstantOffer]) -> [StickerInstantTab] {
        let present = Set(offers.map(\.tab))
        return StickerInstantTab.allCases.filter(present.contains)
    }

    /// L'onglet montré : celui que l'auteur a choisi s'il est encore servi, sinon le premier.
    public static func resolved(_ chosen: StickerInstantTab?, among offered: [StickerInstantTab]) -> StickerInstantTab? {
        guard let chosen, offered.contains(chosen) else { return offered.first }
        return chosen
    }

    /// Les champs de la bande d'un onglet : ceux qu'attendent ses Instants, dans l'ordre de la bande.
    public static func fields(of tab: StickerInstantTab, among offers: [StickerInstantOffer]) -> [StickerInstantData] {
        let wanted = Set(offers.filter { $0.tab == tab }.flatMap(\.fields))
        return StickerInstantData.fields.filter(wanted.contains)
    }
}

// MARK: - La plaque d'un Instant du catalogue

/// **La plaque qu'un dessin du catalogue porte** : `haut` nomme la donnée,
/// `grand` la porte, `petit` porte son compagnon. Ses emplacements voyagent
/// dans `MessageSticker.slots` ; un lecteur qui ne les connaît pas voit
/// l'image jointe, plaque comprise. Sans valeur à porter, pas de plaque.
public enum StickerInstantPlate {
    public static let top = "instant.haut"
    public static let value = "instant.grand"
    public static let detail = "instant.petit"
    public static let keys = [top, value, detail]

    public static func slots(writing datum: StickerInstantData, values: StickerInstantValues,
                             label: (StickerInstantData) -> String) -> [String: String] {
        let field = datum.field
        guard let shown = values.filled[field] else { return [:] }
        let pairs: [(String, String?)] = [
            (top, field == .texte ? nil : label(field)),
            (value, shown),
            (detail, datum.plateCompanion.flatMap { values.filled[$0] }),
        ]
        return Dictionary(uniqueKeysWithValues: pairs.compactMap { key, text in text.map { (key, $0) } })
    }

    /// Les seuls emplacements de la plaque d'un sticker reçu ; vide quand il n'en porte pas.
    public static func of(_ slots: [String: String]) -> [String: String] {
        slots.filter { keys.contains($0.key) && !$0.value.isEmpty }
    }
}

extension StickerCatalogueEntry {
    /// Ce qu'un Instant du catalogue attend ; `nil` pour un sticker qui n'écrit rien.
    public var instantOffer: StickerInstantOffer? {
        guard stickerKind == .instant else { return nil }
        return StickerInstantOffer(writing: instantDatum ?? .texte)
    }
}
