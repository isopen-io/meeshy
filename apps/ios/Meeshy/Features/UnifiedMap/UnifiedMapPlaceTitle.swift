import Foundation
import MeeshySDK

/// Le grain d'un titre de lieu, du plus large au plus fin.
nonisolated enum UnifiedMapPlaceLevel: Int, CaseIterable, Comparable, Sendable {
    case country
    case region
    case city
    case district
    case landmark

    static func < (lhs: UnifiedMapPlaceLevel, rhs: UnifiedMapPlaceLevel) -> Bool {
        lhs.rawValue < rhs.rawValue
    }
}

/// Ce qu'un géocodage inverse sait du centre de la carte, grain par grain. Un nom vide compte pour absent.
nonisolated struct UnifiedMapPlaceParts: Equatable, Sendable {
    var country: String?
    var region: String?
    var city: String?
    var district: String?
    var landmark: String?
    /// Une mer ou un lac : ce qui reste quand le centre n'est dans aucun pays.
    var water: String?

    func name(at level: UnifiedMapPlaceLevel) -> String? {
        let raw: String?
        switch level {
        case .country: raw = country
        case .region: raw = region
        case .city: raw = city
        case .district: raw = district
        case .landmark: raw = landmark
        }
        return Self.said(raw)
    }

    static func said(_ raw: String?) -> String? {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return trimmed
    }
}

/// LE TITRE DE LIEU DE LA CARTE (#24074) : ce que la carte montre, dit en un nom, au grain de son zoom — pays, région,
/// ville, quartier, lieu d'intérêt.
///
/// - Le grain se lit au RAYON du cadre (`UnifiedMapFrame.radiusKm`, la moitié de la plus grande étendue visible) :
///   il ne dépend ni de l'écran ni de la latitude.
/// - Un grain que le géocodage ne nomme pas cède au grain plus LARGE le plus proche (quartier absent : la ville) ;
///   sans rien de plus large, au grain plus fin le plus proche ; en mer, à l'étendue d'eau.
nonisolated struct UnifiedMapPlaceTitle: Equatable, Sendable {
    let level: UnifiedMapPlaceLevel
    let text: String

    /// Les seuils, en kilomètres de rayon : à partir de 400 le pays, de 60 la région, de 6 la ville, de 0,8 le
    /// quartier ; en deçà, le lieu d'intérêt.
    static let countryFromRadiusKm: Double = 400
    static let regionFromRadiusKm: Double = 60
    static let cityFromRadiusKm: Double = 6
    static let districtFromRadiusKm: Double = 0.8

    static func level(radiusKm: Double) -> UnifiedMapPlaceLevel {
        guard radiusKm.isFinite else { return .country }
        if radiusKm >= countryFromRadiusKm { return .country }
        if radiusKm >= regionFromRadiusKm { return .region }
        if radiusKm >= cityFromRadiusKm { return .city }
        return radiusKm >= districtFromRadiusKm ? .district : .landmark
    }

    /// L'ordre dans lequel les grains sont essayés : le grain voulu, les plus larges du plus proche au pays, puis les
    /// plus fins du plus proche au lieu d'intérêt.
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
        case .country: return 1
        case .region: return 0.25
        case .city: return 0.05
        case .district: return 0.01
        case .landmark: return 0.002
        }
    }

    static func cacheKey(center: UnifiedMapPoint, level: UnifiedMapPlaceLevel) -> String {
        let mesh = meshDegrees(level)
        let latitude = Int((center.latitude / mesh).rounded())
        let longitude = Int((center.longitude / mesh).rounded())
        return "\(level.rawValue):\(latitude):\(longitude)"
    }
}
