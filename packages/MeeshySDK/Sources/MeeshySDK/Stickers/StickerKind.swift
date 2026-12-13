import Foundation

// MARK: - Les trois types de sticker (#23115)
//
// Miroir de `STICKER_KINDS` / `stickerKindOf` et de `STICKER_INSTANT_DATA`
// (`packages/shared/types/sticker-catalogue.ts`). Le type se CALCULE : le
// catalogue servi ne change pas de forme.

/// Tout sticker est `normal`, `instant` (il capture une valeur du moment, que
/// le client écrit dans son dessin) ou `duo` (il se combine : une moitié qui,
/// suivie de l'autre, compose la fusion). Mee & Meo ensemble est normal.
public enum StickerKind: String, CaseIterable, Hashable, Sendable {
    case normal
    case instant
    case duo
}

/// La donnée qu'un Instant met en scène. Une donnée qu'un catalogue plus
/// récent ajouterait ne se lit pas ici, mais l'entrée reste un Instant.
public enum StickerInstantData: String, CaseIterable, Hashable, Sendable {
    case heure, date, duree, distance, lieu, meteo, temperature, saison, batterie
    case evenement, combinaison, appareil, musique, sante, jeu, texte, pas, reference
    /// La tension artérielle : saisie par l'auteur (#23816), lue dans Santé plus tard (#23846).
    case tension
    /// Le moment de la journée — aube, matin, midi, après-midi, soir, nuit (#23811) : une donnée de l'horloge.
    case moment

    /// **Les champs de la bande Instant**, dans l'ordre où elle les présente :
    /// ce que l'auteur saisit ou que l'appareil récupère.
    public static let fields: [StickerInstantData] = [
        .heure, .moment, .date, .duree, .saison, .meteo, .temperature, .lieu, .distance, .pas,
        .batterie, .appareil, .tension, .texte, .reference,
    ]

    /// **Ce qu'un Mee écrit dans son dessin** — ses emplacements heure, lieu,
    /// météo et message (`STICKER_LIVE_INSTANT_DATA`). Les autres données
    /// décrivent un dessin figé : elles ne font pas un Instant.
    public var isLive: Bool {
        switch self {
        case .heure, .lieu, .meteo, .texte: true
        default: false
        }
    }

    /// Ce que l'appareil sait remplir seul ; le reste (durée, distance de,
    /// tension, message, référence) attend l'auteur.
    public var isPrefilledByDevice: Bool {
        switch self {
        case .heure, .moment, .date, .saison, .meteo, .temperature, .lieu, .pas, .batterie, .appareil: true
        default: false
        }
    }
}

/// **Ce que l'auteur a saisi ou que l'appareil a prérempli, par donnée.**
/// Immuable : `setting` rend une copie. Une valeur vide ou blanche ne compte
/// pas — la vignette garde alors sa valeur par défaut.
public struct StickerInstantValues: Equatable, Sendable {
    public let values: [StickerInstantData: String]

    public init(_ values: [StickerInstantData: String] = [:]) {
        self.values = values
    }

    public func setting(_ datum: StickerInstantData, to value: String?) -> StickerInstantValues {
        var next = values
        next[datum] = value
        return StickerInstantValues(next)
    }

    public var filled: [StickerInstantData: String] {
        values.compactMapValues { value in
            let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        }
    }
}

extension StickerCatalogueEntry {
    /// La règle de `stickerKindOf` : duo d'abord, instant ensuite — une moitié
    /// qui porte aussi une donnée ne vit qu'avec l'autre moitié (#23215).
    public var stickerKind: StickerKind {
        if duo != nil { return .duo }
        return writesInstantData ? .instant : .normal
    }

    /// `writesInstantData` : un Mee ou un Meo écrit sa donnée dans un emplacement
    /// de son dessin. Un dessin du catalogue qui en déclare une reste normal :
    /// sa valeur est figée dans le dessin, et ce sont les stickers vivants
    /// (`StickerVivant`) qui dessinent la leur (#23432).
    public var writesInstantData: Bool {
        guard let instantData else { return false }
        return render == .mee && StickerInstantData(rawValue: instantData)?.isLive == true
    }

    public var instantDatum: StickerInstantData? {
        instantData.flatMap(StickerInstantData.init(rawValue:))
    }
}

extension StickerPackItem {
    /// Un sticker de pack tiers est normal, sauf s'il se DÉCLARE Instant.
    public var stickerKind: StickerKind {
        kind == .instant ? .instant : .normal
    }
}
