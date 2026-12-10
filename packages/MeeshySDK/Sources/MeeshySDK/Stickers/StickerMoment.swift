import Foundation

// MARK: - Le sticker du moment (#23125)
//
// Miroir de `packages/shared/types/sticker-moment.ts` et de
// `packages/shared/utils/sticker-moment.ts`. Un sticker du catalogue déclare
// sous `q` le moment où il est juste : « Mardi » le mardi, « Le matin » le
// matin, « Joyeux Noël » le 25 décembre. La loi lit le moment de l'APPAREIL
// (l'instant, son fuseau, la météo s'il la connaît) et rend les stickers dont
// la face est celle de maintenant. Tout se lit sur l'appareil. Les vecteurs
// écrits à la main de `packages/shared/fixtures/sticker-moment/` tiennent les
// deux lois ensemble.

/// Les moments de la journée, de l'aube à la nuit, par l'heure locale.
public enum StickerMomentOfDay: String, CaseIterable, Hashable, Sendable, Decodable {
    case aube, matin, midi
    case apresMidi = "apres-midi"
    case soir, nuit

    public static func of(hour: Int) -> StickerMomentOfDay {
        switch hour {
        case ..<5: .nuit
        case ..<8: .aube
        case ..<12: .matin
        case ..<14: .midi
        case ..<18: .apresMidi
        case ..<22: .soir
        default: .nuit
        }
    }
}

public enum StickerHemisphere: String, Hashable, Sendable, Decodable {
    case nord, sud

    private static let southernPrefixes = ["Australia/", "Antarctica/", "America/Argentina/"]

    /// Les fuseaux de l'hémisphère sud hors des trois préfixes : la liste de la loi TS, à l'identique.
    static let southernTimeZones: Set<String> = [
        "Pacific/Auckland", "Pacific/Chatham", "Pacific/Fiji", "Pacific/Noumea", "Pacific/Tahiti",
        "Pacific/Tongatapu", "Pacific/Apia", "Pacific/Efate", "Pacific/Norfolk", "Pacific/Rarotonga",
        "Pacific/Easter", "Pacific/Port_Moresby",
        "America/Buenos_Aires", "America/Santiago", "America/Punta_Arenas", "America/Montevideo",
        "America/Asuncion", "America/La_Paz", "America/Lima", "America/Sao_Paulo", "America/Bahia",
        "America/Maceio", "America/Recife", "America/Fortaleza", "America/Belem", "America/Araguaina",
        "America/Santarem", "America/Manaus", "America/Cuiaba", "America/Campo_Grande",
        "America/Porto_Velho", "America/Rio_Branco", "America/Eirunepe", "America/Noronha",
        "Atlantic/Stanley", "Atlantic/South_Georgia", "Atlantic/St_Helena",
        "Africa/Johannesburg", "Africa/Maputo", "Africa/Windhoek", "Africa/Gaborone", "Africa/Harare",
        "Africa/Lusaka", "Africa/Maseru", "Africa/Mbabane", "Africa/Blantyre", "Africa/Luanda",
        "Africa/Lubumbashi", "Africa/Dar_es_Salaam", "Africa/Kigali", "Africa/Bujumbura",
        "Indian/Antananarivo", "Indian/Mauritius", "Indian/Reunion", "Indian/Mayotte", "Indian/Comoro",
        "Indian/Kerguelen",
        "Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura", "Asia/Dili",
    ]

    /// Le fuseau suit l'appareil quand il voyage, ce que la région de la langue ne fait pas : c'est lui qui dit
    /// si décembre est l'été.
    public static func of(timeZone identifier: String) -> StickerHemisphere {
        let southern = southernPrefixes.contains { identifier.hasPrefix($0) } || southernTimeZones.contains(identifier)
        return southern ? .sud : .nord
    }
}

/// Les saisons météorologiques : décembre à février est l'hiver au nord, l'été au sud.
public enum StickerSeason: String, CaseIterable, Hashable, Sendable, Decodable {
    case printemps, ete, automne, hiver

    public static func of(month: Int, hemisphere: StickerHemisphere) -> StickerSeason {
        let northern: StickerSeason = switch month {
        case 3...5: .printemps
        case 6...8: .ete
        case 9...11: .automne
        default: .hiver
        }
        return hemisphere == .nord ? northern : northern.opposite
    }

    private var opposite: StickerSeason {
        switch self {
        case .printemps: .automne
        case .ete: .hiver
        case .automne: .printemps
        case .hiver: .ete
        }
    }
}

public enum StickerWeather: String, CaseIterable, Hashable, Sendable, Decodable {
    case soleil, eclaircies, nuages, pluie, deluge, orage, neige, grele, brouillard, vent, canicule, gel
}

/// **Le moment où un sticker est juste** : exactement une dimension. `jour` 1 = lundi … 7 = dimanche (ISO 8601),
/// `heure` l'heure pile de 0 à 23, `mois` de 1 à 12, `fete` « MM-JJ ». Une face qu'un catalogue plus récent
/// écrirait autrement ne se décode pas : l'entrée reste, sans moment.
public enum StickerMomentFace: Hashable, Sendable, Decodable {
    case fete(String)
    case jour(Int)
    case moment(StickerMomentOfDay)
    case heure(Int)
    case mois(Int)
    case saison(StickerSeason)
    case meteo(StickerWeather)

    /// L'ordre dans lequel le moment propose : la fête (un jour par an), ce par quoi on nomme le moment en
    /// parlant, l'heure pile, les cadres larges, puis la météo connue.
    public enum Dimension: String, CaseIterable, Sendable, CodingKey {
        case fete, jour, moment, heure, mois, saison, meteo
    }

    public var dimension: Dimension {
        switch self {
        case .fete: .fete
        case .jour: .jour
        case .moment: .moment
        case .heure: .heure
        case .mois: .mois
        case .saison: .saison
        case .meteo: .meteo
        }
    }

    private struct AnyKey: CodingKey {
        let stringValue: String
        var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }

    public init(from decoder: Decoder) throws {
        let keys = try decoder.container(keyedBy: AnyKey.self).allKeys
        guard keys.count == 1, let dimension = keys.first.flatMap({ Dimension(stringValue: $0.stringValue) }) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath,
                                                    debugDescription: "une face porte exactement une dimension connue"))
        }
        guard let face = try Self.face(dimension, in: decoder.container(keyedBy: Dimension.self)) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath,
                                                    debugDescription: "valeur hors de sa dimension"))
        }
        self = face
    }

    private static func face(_ dimension: Dimension,
                             in values: KeyedDecodingContainer<Dimension>) throws -> StickerMomentFace? {
        switch dimension {
        case .fete: return try isFeast(values.decode(String.self, forKey: .fete)).map(StickerMomentFace.fete)
        case .jour: return try whole(values.decode(Int.self, forKey: .jour), in: 1...7).map(StickerMomentFace.jour)
        case .moment: return try StickerMomentFace.moment(values.decode(StickerMomentOfDay.self, forKey: .moment))
        case .heure: return try whole(values.decode(Int.self, forKey: .heure), in: 0...23).map(StickerMomentFace.heure)
        case .mois: return try whole(values.decode(Int.self, forKey: .mois), in: 1...12).map(StickerMomentFace.mois)
        case .saison: return try StickerMomentFace.saison(values.decode(StickerSeason.self, forKey: .saison))
        case .meteo: return try StickerMomentFace.meteo(values.decode(StickerWeather.self, forKey: .meteo))
        }
    }

    private static func whole(_ value: Int, in range: ClosedRange<Int>) -> Int? {
        range.contains(value) ? value : nil
    }

    /// « MM-JJ » : deux chiffres, un tiret, deux chiffres ; un mois de 01 à 12, un jour de 01 à 31.
    private static func isFeast(_ value: String) -> String? {
        let parts = value.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 2, parts.allSatisfy({ $0.count == 2 && $0.allSatisfy(\.isASCIIDigit) }),
              let month = Int(parts[0]), let day = Int(parts[1]),
              (1...12).contains(month), (1...31).contains(day) else { return nil }
        return value
    }
}

/// **Ce que le moment lit**, avec les valeurs des faces. `heure` est l'heure pile la PLUS PROCHE (8 h 29 ⇒ 8,
/// 8 h 30 ⇒ 9) : une « heure pile » ne se propose qu'à moins d'une demi-heure d'elle. `moment` suit l'heure
/// locale réelle ; `meteo` est `nil` quand l'appareil ne la connaît pas.
public struct StickerMomentReading: Hashable, Sendable, Decodable {
    public let jour: Int
    public let heure: Int
    public let moment: StickerMomentOfDay
    public let mois: Int
    public let saison: StickerSeason
    public let fete: String
    public let meteo: StickerWeather?

    public init(jour: Int, heure: Int, moment: StickerMomentOfDay, mois: Int, saison: StickerSeason,
                fete: String, meteo: StickerWeather? = nil) {
        self.jour = jour
        self.heure = heure
        self.moment = moment
        self.mois = mois
        self.saison = saison
        self.fete = fete
        self.meteo = meteo
    }
}

/// **La loi du sticker du moment**, pure : l'hôte lui remet l'instant, le fuseau et la météo qu'il connaît.
public enum StickerMoment {

    public static func reading(at date: Date, in timeZone: TimeZone, weather: StickerWeather? = nil) -> StickerMomentReading {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.weekday, .month, .day, .hour, .minute], from: date)
        let hour = parts.hour ?? 0
        let month = parts.month ?? 1
        let day = parts.day ?? 1
        return StickerMomentReading(
            jour: ((parts.weekday ?? 2) + 5) % 7 + 1,
            heure: (hour + ((parts.minute ?? 0) >= 30 ? 1 : 0)) % 24,
            moment: .of(hour: hour),
            mois: month,
            saison: .of(month: month, hemisphere: .of(timeZone: timeZone.identifier)),
            fete: twoDigits(month) + "-" + twoDigits(day),
            meteo: weather
        )
    }

    private static func twoDigits(_ value: Int) -> String {
        value < 10 ? "0\(value)" : "\(value)"
    }

    public static func isNow(_ face: StickerMomentFace, reading: StickerMomentReading) -> Bool {
        switch face {
        case .fete(let value): value == reading.fete
        case .jour(let value): value == reading.jour
        case .moment(let value): value == reading.moment
        case .heure(let value): value == reading.heure
        case .mois(let value): value == reading.mois
        case .saison(let value): value == reading.saison
        case .meteo(let value): value == reading.meteo
        }
    }

    /// Les entrées dont la face est celle de maintenant, de la fête à la météo connue ; l'ordre reçu départage
    /// deux faces d'une même dimension. Une entrée sans face ne sort pas.
    public static func now<Entry>(_ entries: [Entry], reading: StickerMomentReading,
                                  face: (Entry) -> StickerMomentFace?) -> [Entry] {
        let ranked = entries.enumerated().compactMap { index, entry -> (rank: Int, index: Int, entry: Entry)? in
            guard let face = face(entry), isNow(face, reading: reading),
                  let rank = StickerMomentFace.Dimension.allCases.firstIndex(of: face.dimension) else { return nil }
            return (rank, index, entry)
        }
        return ranked.sorted { ($0.rank, $0.index) < ($1.rank, $1.index) }.map(\.entry)
    }

    public static func now(_ entries: [StickerCatalogueEntry], reading: StickerMomentReading) -> [StickerCatalogueEntry] {
        now(entries, reading: reading, face: \.moment)
    }
}

private extension Character {
    var isASCIIDigit: Bool { isASCII && isNumber }
}
