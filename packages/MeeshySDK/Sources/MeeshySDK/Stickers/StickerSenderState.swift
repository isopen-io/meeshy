import CoreLocation
import Foundation

// MARK: - Ce qu'un Instant en direct suit chez l'expéditeur (#23813, #23815)

/// **L'expéditeur tel que la conversation le connaît EN DIRECT** : sa position, le nom du lieu où il est,
/// et l'état de son téléphone, publiés par le partage de position en direct.
///
/// Le lecteur n'en sait jamais plus que ce que le partage lui montre déjà : sans partage en cours, il n'y a
/// pas d'état, et l'Instant garde la valeur saisie à l'envoi. L'hôte nomme le lieu (`place`) ; le SDK ne
/// géocode rien.
public struct StickerSenderState: Equatable, Sendable {
    public let latitude: Double
    public let longitude: Double
    /// Le nom du lieu où est l'expéditeur, résolu par l'hôte ; `nil` tant qu'il ne l'est pas.
    public let place: String?
    public let device: LiveDeviceState?

    public init(latitude: Double, longitude: Double, place: String? = nil, device: LiveDeviceState? = nil) {
        self.latitude = latitude
        self.longitude = longitude
        self.place = place
        self.device = device
    }

    /// **Ce que l'Instant montre à la place de la saisie** : chaque donnée suivie qu'il porte et que cet état
    /// sait écrire. Une donnée qu'il ne sait pas écrire (un lieu encore anonyme, une distance sans
    /// destination, une batterie inconnue) n'apparaît pas : la saisie reste.
    public func texts(_ data: [StickerInstantData], target: StickerLiveTarget?,
                      locale: Locale = .current) -> [StickerInstantData: String] {
        let pairs: [(StickerInstantData, String)] = StickerLive.following(in: data).compactMap { datum in
            let text: String? = switch datum {
            case .lieu: place.flatMap { StickerVivant.clipped($0).nonEmpty }
            case .distance: target.map { Self.distanceText(meters: distance(to: $0), locale: locale) }
            case .batterie: device?.batteryText
            default: nil
            }
            return text.map { (datum, $0) }
        }
        return Dictionary(pairs, uniquingKeysWith: { first, _ in first })
    }

    /// La distance à vol d'oiseau jusqu'à la destination, en mètres.
    public func distance(to target: StickerLiveTarget) -> Double {
        CLLocation(latitude: latitude, longitude: longitude)
            .distance(from: CLLocation(latitude: target.latitude, longitude: target.longitude))
    }

    /// « 850 m », « 3,2 km », « 12 km » — en milles là où le lecteur compte en milles.
    public static func distanceText(meters: Double, locale: Locale = .current) -> String {
        let imperial = locale.measurementSystem == .us || locale.measurementSystem == .uk
        let meters = max(0, meters)
        let measurement: Measurement<UnitLength> = if imperial {
            meters < 160 ? Measurement(value: (meters * 3.28084 / 10).rounded() * 10, unit: .feet)
                : Measurement(value: meters / 1609.344, unit: .miles)
        } else {
            meters < 1000 ? Measurement(value: (meters / 10).rounded() * 10, unit: .meters)
                : Measurement(value: meters / 1000, unit: .kilometers)
        }
        let fraction = measurement.value < 10 && measurement.unit != .meters && measurement.unit != .feet ? 1 : 0
        return measurement.formatted(.measurement(width: .abbreviated, usage: .asProvided,
                                                  numberFormatStyle: .number.precision(.fractionLength(0...fraction)))
            .locale(locale))
    }
}

extension LiveDeviceState {
    /// « 45 % », « 45 % ⚡ » sur le secteur — l'écriture de la bande des Instants ; `nil` sans niveau.
    public var batteryText: String? {
        guard let battery else { return nil }
        return charging == true ? "\(battery) % ⚡" : "\(battery) %"
    }
}

// MARK: - La destination d'une route en direct

/// **La destination qu'une route en direct vise**, posée à l'envoi : la distance se recalcule jusqu'à elle.
/// Elle voyage dans l'emplacement `cible`, en degrés à quatre décimales (une dizaine de mètres) ; un lecteur
/// qui ne la connaît pas l'ignore.
public struct StickerLiveTarget: Equatable, Sendable {
    /// L'emplacement qui porte la destination d'une route en direct.
    public static let slot = "cible"

    public let latitude: Double
    public let longitude: Double

    /// `nil` hors des bornes de la Terre.
    public init?(latitude: Double, longitude: Double) {
        guard latitude.isFinite, longitude.isFinite, (-90...90).contains(latitude), (-180...180).contains(longitude)
        else { return nil }
        self.latitude = latitude
        self.longitude = longitude
    }

    /// Ce que l'Instant ajoute à ses emplacements.
    public var slots: [String: String] {
        [Self.slot: String(format: "%.4f,%.4f", locale: Locale(identifier: "en_US_POSIX"), latitude, longitude)]
    }

    /// La destination qu'un sticker reçu porte ; `nil` si elle manque ou est mal formée.
    public static func of(_ slots: [String: String]) -> StickerLiveTarget? {
        let parts = (slots[slot] ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
        guard parts.count == 2, let latitude = Double(parts[0]), let longitude = Double(parts[1]) else { return nil }
        return StickerLiveTarget(latitude: latitude, longitude: longitude)
    }
}

private extension String {
    var nonEmpty: String? { isEmpty ? nil : self }
}
