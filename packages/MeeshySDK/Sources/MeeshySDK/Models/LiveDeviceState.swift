import Foundation

// MARK: - L'état du téléphone en direct (#23812)

/// Le réseau de l'appareil de l'expéditeur, tel qu'il le déclare.
public enum LiveDeviceNetwork: String, Codable, Sendable, Equatable, CaseIterable {
    case wifi
    case cellular
    case offline
}

/// **L'état du téléphone** que l'expéditeur publie avec sa position en direct,
/// pour la carte et les Instants vivants (#23812, #23815).
///
/// Chaque champ est optionnel : l'appareil ne publie que ce qu'il sait. Ce qui
/// part est minimal : la batterie est ramenée au palier de 5 % ici, et le serveur
/// l'arrondit de nouveau, si bien qu'aucun pourcent exact ne voyage.
///
/// La lecture est TOLÉRANTE : une valeur que ce client ne connaît pas (un réseau
/// nommé par une version future, une batterie mal formée) retire ce champ seul,
/// jamais l'événement qui le porte. Un partage de position ne disparaît pas
/// parce qu'un indicateur secondaire a changé de forme.
public struct LiveDeviceState: Codable, Sendable, Equatable {
    /// Le pas de la batterie, en points de pourcentage.
    public static let batteryStep = 5

    /// 0 à 100, multiple de `batteryStep`.
    public let battery: Int?
    public let charging: Bool?
    public let network: LiveDeviceNetwork?

    public init(battery: Int? = nil, charging: Bool? = nil, network: LiveDeviceNetwork? = nil) {
        self.battery = battery.map(Self.stepped)
        self.charging = charging
        self.network = network
    }

    /// Un état depuis la fraction que rend le système (`0…1`, `-1` quand le niveau est inconnu).
    public init(batteryFraction: Float?, charging: Bool?, network: LiveDeviceNetwork?) {
        let percent = batteryFraction.flatMap { $0 < 0 ? nil : Int(($0 * 100).rounded()) }
        self.init(battery: percent, charging: charging, network: network)
    }

    /// Rien de connu : l'état ne vaut pas d'être envoyé.
    public var isEmpty: Bool { battery == nil && charging == nil && network == nil }

    private enum CodingKeys: String, CodingKey { case battery, charging, network }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let battery = (try? container.decodeIfPresent(Double.self, forKey: .battery))
            .flatMap { $0.isFinite && (0...100).contains($0) ? Int($0.rounded()) : nil }
        let charging = try? container.decodeIfPresent(Bool.self, forKey: .charging)
        let network = (try? container.decodeIfPresent(String.self, forKey: .network))
            .flatMap(LiveDeviceNetwork.init(rawValue:))
        self.init(battery: battery, charging: charging, network: network)
    }

    /// Ramène un pourcentage au palier le plus proche, borné à `0…100`.
    static func stepped(_ percent: Int) -> Int {
        let clamped = min(100, max(0, percent))
        let step = Double(batteryStep)
        return Int((Double(clamped) / step).rounded()) * batteryStep
    }
}
