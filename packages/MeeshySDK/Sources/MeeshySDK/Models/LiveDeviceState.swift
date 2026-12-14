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
/// Le serveur DATE l'état à sa réception (`reportedAt`) : une mise à jour qui n'en
/// porte pas garde l'état connu avec SA date, si bien qu'un indicateur figé depuis
/// une heure ne se présente pas comme frais. Le client ne l'envoie jamais.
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
    /// Quand le serveur a reçu cet état ; `nil` sur un état composé par ce client.
    public let reportedAt: Date?

    public init(
        battery: Int? = nil,
        charging: Bool? = nil,
        network: LiveDeviceNetwork? = nil,
        reportedAt: Date? = nil
    ) {
        self.battery = battery.map(Self.stepped)
        self.charging = charging
        self.network = network
        self.reportedAt = reportedAt
    }

    /// Un état depuis la fraction que rend le système (`0…1`, `-1` quand le niveau est inconnu).
    public init(batteryFraction: Float?, charging: Bool?, network: LiveDeviceNetwork?) {
        let percent = batteryFraction.flatMap { $0 < 0 ? nil : Int(($0 * 100).rounded()) }
        self.init(battery: percent, charging: charging, network: network)
    }

    /// Rien de connu : l'état ne vaut pas d'être envoyé.
    public var isEmpty: Bool { battery == nil && charging == nil && network == nil }

    private enum CodingKeys: String, CodingKey { case battery, charging, network, reportedAtMs }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let battery = (try? container.decodeIfPresent(Double.self, forKey: .battery))
            .flatMap { $0.isFinite && (0...100).contains($0) ? Int($0.rounded()) : nil }
        let charging = try? container.decodeIfPresent(Bool.self, forKey: .charging)
        let network = (try? container.decodeIfPresent(String.self, forKey: .network))
            .flatMap(LiveDeviceNetwork.init(rawValue:))
        let reportedAt = (try? container.decodeIfPresent(Double.self, forKey: .reportedAtMs))
            .flatMap { $0.isFinite ? Date(timeIntervalSince1970: $0 / 1000) : nil }
        self.init(battery: battery, charging: charging, network: network, reportedAt: reportedAt)
    }

    /// La date est posée par le serveur : ce client ne l'envoie jamais.
    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(battery, forKey: .battery)
        try container.encodeIfPresent(charging, forKey: .charging)
        try container.encodeIfPresent(network, forKey: .network)
    }

    /// Ramène un pourcentage au palier le plus proche, borné à `0…100`.
    static func stepped(_ percent: Int) -> Int {
        let clamped = min(100, max(0, percent))
        let step = Double(batteryStep)
        return Int((Double(clamped) / step).rounded()) * batteryStep
    }
}

// MARK: - Depuis les relevés de l'appareil

extension LiveDeviceNetwork {
    /// Le réseau tel que l'app le mesure, au grain que le partage publie : la qualité du cellulaire ne part pas.
    public init(_ condition: NetworkCondition) {
        switch condition {
        case .wifi: self = .wifi
        case .goodCellular, .badCellular: self = .cellular
        case .offline: self = .offline
        }
    }
}

extension LiveDeviceState {
    /// L'état publié depuis un relevé de batterie (`nil` quand le niveau est inconnu) et le réseau mesuré.
    /// Le mode économie d'énergie ne part pas : il n'est pas dans le contrat.
    public init(reading: BatteryReading?, network: NetworkCondition?) {
        self.init(
            battery: reading?.level,
            charging: reading?.charging,
            network: network.map(LiveDeviceNetwork.init)
        )
    }
}
