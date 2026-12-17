import Foundation
import MeeshySDK

/// Le grain d'un titre de lieu, du plus large au plus fin.
/// Le lieu d'intérêt se range juste au-dessus de la rue : sans nom de rue (un parc, une place), c'est lui qui nomme.
nonisolated enum UnifiedMapPlaceLevel: Int, CaseIterable, Comparable, Sendable {
    case continent
    case country
    case region
    case city
    case district
    case landmark
    case street

    static func < (lhs: UnifiedMapPlaceLevel, rhs: UnifiedMapPlaceLevel) -> Bool {
        lhs.rawValue < rhs.rawValue
    }
}

/// Ce qu'un géocodage inverse sait du centre de la carte, grain par grain. Un nom vide compte pour absent.
nonisolated struct UnifiedMapPlaceParts: Equatable, Sendable {
    /// Le continent du pays, nommé dans la langue du lecteur (`continentName`).
    var continent: String?
    var country: String?
    var region: String?
    var city: String?
    var district: String?
    var landmark: String?
    /// La rue, avec son numéro quand le géocodage le sait (`street(name:number:isoCountryCode:)`).
    var street: String?
    /// Une mer ou un lac : ce qui reste quand le centre n'est dans aucun pays.
    var water: String?

    func name(at level: UnifiedMapPlaceLevel) -> String? {
        let raw: String?
        switch level {
        case .continent: raw = continent
        case .country: raw = country
        case .region: raw = region
        case .city: raw = city
        case .district: raw = district
        case .landmark: raw = landmark
        case .street: raw = street
        }
        return Self.said(raw)
    }

    // MARK: - Le continent (#24117)

    /// Les Amériques (« 019 ») se disent en deux : le Sud (« 005 ») et le Nord, Amérique centrale et Caraïbes
    /// comprises (« 003 ») — personne ne dit « je suis dans les Amériques ».
    static let americas = "019"
    static let southAmerica = "005"
    static let northAmerica = "003"

    /// Le code UN M.49 du continent d'un pays, `nil` sans pays (en mer, en Antarctique).
    static func continentCode(isoCountryCode: String?) -> String? {
        guard let code = said(isoCountryCode) else { return nil }
        let region = Locale.Region(code.uppercased())
        guard let continent = region.continent?.identifier else { return nil }
        guard continent == americas else { return continent }
        return region.containingRegion?.identifier == southAmerica ? southAmerica : northAmerica
    }

    static func continentName(isoCountryCode: String?, locale: Locale) -> String? {
        continentCode(isoCountryCode: isoCountryCode).flatMap { locale.localizedString(forRegionCode: $0) }
    }

    // MARK: - La rue et son numéro (#24117)

    /// Les pays qui écrivent le numéro AVANT la rue (« 12 rue de Rivoli », « 221B Baker Street ») ; ailleurs il la
    /// suit (« Calle Mayor 5 », « Hauptstraße 3 »).
    static let numberFirstCountries: Set<String> = [
        "FR", "MC", "LU", "US", "CA", "GB", "IE", "AU", "NZ", "ZA", "IN", "SG", "PH", "MY", "IL",
    ]

    static func street(name: String?, number: String?, isoCountryCode: String?) -> String? {
        guard let name = said(name) else { return nil }
        guard let number = said(number) else { return name }
        let numberFirst = said(isoCountryCode).map { numberFirstCountries.contains($0.uppercased()) } ?? false
        return numberFirst ? "\(number) \(name)" : "\(name) \(number)"
    }

    static func said(_ raw: String?) -> String? {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return trimmed
    }
}

/// LE TITRE DE LIEU DE LA CARTE (#24074, #24117) : ce que la carte montre, dit en un nom, au grain de son zoom —
/// continent (ou océan), pays, région, ville, quartier ou arrondissement, rue avec son numéro.
///
/// - Le grain se lit au RAYON du cadre (`UnifiedMapFrame.radiusKm`, la moitié de la plus grande étendue visible) :
///   il ne dépend ni de l'écran ni de la latitude.
/// - Un grain que le géocodage ne nomme pas cède au grain plus LARGE le plus proche (quartier absent : la ville) ;
///   sans rien de plus large, au grain plus fin le plus proche ; en mer, à l'étendue d'eau. Une rue sans nom cède au
///   lieu d'intérêt (un parc, une place), puis au quartier.
nonisolated struct UnifiedMapPlaceTitle: Equatable, Sendable {
    let level: UnifiedMapPlaceLevel
    let text: String

    /// Les seuils, en kilomètres de rayon : à partir de 2 000 le continent, de 400 le pays, de 60 la région, de 6 la
    /// ville, de 0,8 le quartier ; en deçà, la rue.
    static let continentFromRadiusKm: Double = 2_000
    static let countryFromRadiusKm: Double = 400
    static let regionFromRadiusKm: Double = 60
    static let cityFromRadiusKm: Double = 6
    static let districtFromRadiusKm: Double = 0.8

    static func level(radiusKm: Double) -> UnifiedMapPlaceLevel {
        guard radiusKm.isFinite else { return .continent }
        if radiusKm >= continentFromRadiusKm { return .continent }
        if radiusKm >= countryFromRadiusKm { return .country }
        if radiusKm >= regionFromRadiusKm { return .region }
        if radiusKm >= cityFromRadiusKm { return .city }
        return radiusKm >= districtFromRadiusKm ? .district : .street
    }

    /// L'ordre dans lequel les grains sont essayés : le grain voulu, les plus larges du plus proche au continent, puis
    /// les plus fins du plus proche à la rue.
    static func fallbackOrder(from level: UnifiedMapPlaceLevel) -> [UnifiedMapPlaceLevel] {
        let all = UnifiedMapPlaceLevel.allCases
        let wider = all.filter { $0 < level }.reversed()
        let finer = all.filter { $0 > level }
        return [level] + wider + finer
    }

    static func resolve(radiusKm: Double, parts: UnifiedMapPlaceParts) -> UnifiedMapPlaceTitle? {
        let wanted = level(radiusKm: radiusKm)
        let named = fallbackOrder(from: wanted).lazy.compactMap { level in
            parts.name(at: level).map { UnifiedMapPlaceTitle(level: level, text: $0) }
        }.first
        return named ?? UnifiedMapPlaceParts.said(parts.water).map { UnifiedMapPlaceTitle(level: wanted, text: $0) }
    }

    /// La maille de la mémoire, en degrés : un centre qui bouge sous la maille de son grain ne redemande rien.
    static func meshDegrees(_ level: UnifiedMapPlaceLevel) -> Double {
        switch level {
        case .continent: return 10
        case .country: return 1
        case .region: return 0.25
        case .city: return 0.05
        case .district: return 0.01
        case .landmark: return 0.002
        case .street: return 0.0005
        }
    }

    static func cacheKey(center: UnifiedMapPoint, level: UnifiedMapPlaceLevel) -> String {
        let mesh = meshDegrees(level)
        let latitude = Int((center.latitude / mesh).rounded())
        let longitude = Int((center.longitude / mesh).rounded())
        return "\(level.rawValue):\(latitude):\(longitude)"
    }
}
