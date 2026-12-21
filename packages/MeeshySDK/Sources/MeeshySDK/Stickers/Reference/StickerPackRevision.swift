import Foundation

/// **Le manifeste d'une version de pack de stickers (#23141, #23143)** — `StickerPackRevision` de
/// `packages/shared/types/sticker-pack-revision.ts` : ce que publie un pack à chaque version IMMUABLE, et ce
/// que lit chaque client pour afficher un sticker cité par référence (`(pack, rev, key)`).
///
/// `read` est le juge du FORMAT, le même que celui de la passerelle : il rend une COPIE qui ne porte que les
/// champs connus, ou ses problèmes. Le décodage passe par lui, et l'encodage écrit la copie ; ses parties ne
/// se décodent pas seules, aucune ne contourne le juge.
public struct StickerPackRevision: Hashable, Sendable, Codable {
    public let pack: String
    public let rev: Int
    public let publisher: PackPublisherRef
    /// Toujours en français, et dans les autres langues que l'éditeur sert.
    public let names: [String: StickerPackText]
    /// En Meeshes ; `nil` quand le pack est gratuit.
    public let price: Int?
    /// Dans l'ordre de l'éditeur ; un item en nomme une par sa clé.
    public let categories: [StickerPackCategory]
    public let items: [StickerPackRevisionItem]
    public let combinations: [StickerCombination]

    init(pack: String, rev: Int, publisher: PackPublisherRef, names: [String: StickerPackText], price: Int?,
         categories: [StickerPackCategory], items: [StickerPackRevisionItem], combinations: [StickerCombination]) {
        self.pack = pack
        self.rev = rev
        self.publisher = publisher
        self.names = names
        self.price = price
        self.categories = categories
        self.items = items
        self.combinations = combinations
    }

    private enum CodingKeys: String, CodingKey {
        case pack, rev, publisher, names, price, categories, items, combinations
    }

    public init(from decoder: any Decoder) throws {
        let reading = Self.read(try StickerJSONValue(from: decoder))
        guard let revision = reading.revision else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath,
                                                    debugDescription: "manifeste refusé : \(reading.problems)"))
        }
        self = revision
    }
}

/// Le nom d'un pack dans une langue, et sa description.
public struct StickerPackText: Hashable, Sendable, Encodable {
    public let name: String
    public let description: String
}

/// Une catégorie du pack : la variété des suggestions et le libellé de la fiche d'un sticker. Elle appartient
/// à son manifeste.
public struct StickerPackCategory: Hashable, Sendable, Encodable {
    public let key: String
    /// Toujours en français, et dans les autres langues que l'éditeur sert.
    public let labels: [String: String]
}

/// Un item d'une version de pack : sa clé, ses titres, son repli, son sens, ses variantes et ses zones.
public struct StickerPackRevisionItem: Hashable, Sendable, Encodable {
    public let key: String
    /// Toujours en français, et dans les autres langues que l'éditeur sert.
    public let titles: [String: String]
    public let alt: String
    public let meaning: StickerPackItemMeaning
    public let variants: [StickerPackVariant]
    public let zones: [StickerPackTextZone]
    /// Les jauges qui montrent la valeur d'une zone (#23532), peintes par le client par-dessus l'actif. Vide sans
    /// jauge ; une jauge que ce lecteur ne comprend pas, ou qui lit un emplacement sans zone, s'est retirée.
    public let gauges: [StickerValueGauge]

    init(key: String, titles: [String: String], alt: String, meaning: StickerPackItemMeaning,
         variants: [StickerPackVariant], zones: [StickerPackTextZone], gauges: [StickerValueGauge] = []) {
        self.key = key
        self.titles = titles
        self.alt = alt
        self.meaning = meaning
        self.variants = variants
        self.zones = zones
        self.gauges = gauges
    }

    private enum CodingKeys: String, CodingKey { case key, titles, alt, meaning, variants, zones, gauges }

    /// La copie du web : `gauges` n'est écrit que s'il en porte une.
    public func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(key, forKey: .key)
        try fields.encode(titles, forKey: .titles)
        try fields.encode(alt, forKey: .alt)
        try fields.encode(meaning, forKey: .meaning)
        try fields.encode(variants, forKey: .variants)
        try fields.encode(zones, forKey: .zones)
        if !gauges.isEmpty { try fields.encode(gauges, forKey: .gauges) }
    }
}

/// Le sens d'un item : une humeur, une catégorie du même manifeste, des mots-clés par langue et un moment.
/// Une humeur hors de `StickerMood` ou un moment illisible s'effacent, sans refuser l'item.
public struct StickerPackItemMeaning: Hashable, Sendable, Encodable {
    public let mood: StickerMood?
    public let category: String?
    public let keywords: [String: [String]]
    public let moment: StickerMomentFace?

    private enum CodingKeys: String, CodingKey { case mood, category, keywords, moment }

    public func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encodeIfPresent(mood, forKey: .mood)
        try fields.encodeIfPresent(category, forKey: .category)
        try fields.encode(keywords, forKey: .keywords)
        guard let moment else { return }
        var face = fields.nestedContainer(keyedBy: StickerMomentFace.Dimension.self, forKey: .moment)
        switch moment {
        case .fete(let day): try face.encode(day, forKey: .fete)
        case .jour(let day): try face.encode(day, forKey: .jour)
        case .moment(let part): try face.encode(part.rawValue, forKey: .moment)
        case .heure(let hour): try face.encode(hour, forKey: .heure)
        case .mois(let month): try face.encode(month, forKey: .mois)
        case .saison(let season): try face.encode(season.rawValue, forKey: .saison)
        case .meteo(let weather): try face.encode(weather.rawValue, forKey: .meteo)
        }
    }
}

/// Un actif pour une langue, ou pour toutes (`*`), adressé par son empreinte.
public struct StickerPackVariant: Hashable, Sendable, Encodable, StickerLanguageVariant {
    public let lang: String
    public let format: StickerAssetFormat
    /// L'empreinte SHA-256 de l'actif, en hexadécimal minuscule.
    public let sha256: String
    public let bytes: Int

    public init(lang: String, format: StickerAssetFormat, sha256: String, bytes: Int) {
        self.lang = lang
        self.format = format
        self.sha256 = sha256
        self.bytes = bytes
    }

    /// Le nom de fichier de l'actif : les seize premiers caractères de son empreinte, puis son format. Il ne
    /// désigne qu'un actif sans le prouver : ce qu'un cache sert se juge à l'empreinte ENTIÈRE.
    public var assetFile: String { "\(sha256.prefix(16)).\(format.rawValue)" }

    /// L'adresse de l'actif, servie sans expiration : `/api/v1/pack-assets/<sha16>.<ext>`.
    public var assetPath: String { PackAssetsEndpoint.byFile(file: assetFile).path }
}

/// Les deux formats d'un actif : un film `.lottie` ou une image `.webp`.
public enum StickerAssetFormat: String, Hashable, Sendable, Codable, CaseIterable {
    case lottie
    case webp

    /// Le poids d'un actif au plus : le profil de publication d'un film, et celui d'une image animée.
    public var maxBytes: Int {
        switch self {
        case .lottie: 98_304
        case .webp: 512_000
        }
    }
}

/// Les humeurs d'un sticker (`STICKER_MOODS`), dans leur ordre.
public enum StickerMood: String, Hashable, Sendable, Codable, CaseIterable {
    case joie, rire, fete, amour, tendresse, coquin, cool, fierte, surprise, peur, stress, rage, agacement, refus
    case boude, jalousie, tristesse
    case coeurBrise = "coeur-brise"
    case morose, nostalgie, fatigue, douleur, gene, faim, salut, soutien, defi, morbide, quotidien
}

/// Un problème d'un manifeste : `path` suit le manifeste (`items.2.variants.1.lang`), vide pour le manifeste entier.
public struct StickerPackRevisionProblem: Hashable, Sendable, Codable, CustomStringConvertible {

    public enum Code: String, Hashable, Sendable, Codable, CaseIterable {
        case invalid
        case reservedSlug = "reserved-slug"
        case duplicateCategory = "duplicate-category"
        case duplicateKey = "duplicate-key"
        case unknownCategory = "unknown-category"
        case missingAnyVariant = "missing-any-variant"
        case duplicateVariant = "duplicate-variant"
        case variantTooHeavy = "variant-too-heavy"
        case assetAddressCollision = "asset-address-collision"
        case duplicateSlot = "duplicate-slot"
        case zonesOverlap = "zones-overlap"
        case zoneOutside = "zone-outside"
        case fontRange = "font-range"
        case defaultTooLong = "default-too-long"
        case defaultOverflows = "default-overflows"
        case longestOverflows = "longest-overflows"
        case combinationUnknownItem = "combination-unknown-item"
        case combinationFusionHasZones = "combination-fusion-has-zones"
        case combinationFusionIsAHalf = "combination-fusion-is-a-half"
        case duplicateCombinationKey = "duplicate-combination-key"
        case combinationPairTaken = "combination-pair-taken"
    }

    public let path: String
    public let code: Code

    public init(path: String, code: Code) {
        self.path = path
        self.code = code
    }

    public var description: String { "\(path):\(code.rawValue)" }
}

/// Ce que rend le juge : la copie du manifeste, ou ses problèmes.
public enum StickerPackRevisionReading: Hashable, Sendable {
    case admitted(StickerPackRevision)
    case refused([StickerPackRevisionProblem])

    public var revision: StickerPackRevision? {
        guard case .admitted(let revision) = self else { return nil }
        return revision
    }

    public var problems: [StickerPackRevisionProblem] {
        guard case .refused(let problems) = self else { return [] }
        return problems
    }
}
