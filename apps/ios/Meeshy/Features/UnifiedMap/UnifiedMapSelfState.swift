import CoreLocation
import Foundation
import MeeshySDK

/// La carte de configuration de mon partage (#22199) : OUVERTE d'office à l'ouverture de la carte, repliée d'un geste
/// en une poignée qui la rouvre. Une personne choisie la fait céder sans la replier.
nonisolated enum UnifiedMapSelfPanel: Equatable, Sendable {
    case open, folded

    static let atOpening: UnifiedMapSelfPanel = .open
}

/// Où en est l'accès à ma position, pour la carte de configuration (#22199). Les mêmes quatre états sur Android.
nonisolated enum UnifiedMapSelfAccess: Equatable, Sendable {
    /// Ma position est connue : mon épingle est posée.
    case located
    /// L'accès est accordé, le relevé n'est pas encore arrivé.
    case locating
    /// L'accès n'a jamais été demandé : « Activer » le demande.
    case askable
    /// L'accès est refusé : « Activer » ouvre les réglages du système, seul endroit où il se rend.
    case refused

    static func make(status: CLAuthorizationStatus, hasPosition: Bool) -> UnifiedMapSelfAccess {
        guard !hasPosition else { return .located }
        switch status {
        case .authorizedWhenInUse, .authorizedAlways: return .locating
        case .notDetermined: return .askable
        default: return .refused
        }
    }

    var offersToEnable: Bool { self == .askable || self == .refused }
}

/// MA BATTERIE SUR MON ÉPINGLE (#22199) : le niveau lu sur l'appareil, que quelqu'un me voie ou non. Un niveau inconnu
/// (simulateur, surveillance coupée) ne dessine rien. Ses seuils sont ceux du contrat partagé, comme sur Android.
nonisolated struct UnifiedMapSelfBattery: Equatable, Sendable {
    nonisolated enum Tone: Equatable, Sendable { case normal, low, critical, charging }

    let level: Int
    let charging: Bool

    static func make(_ reading: BatteryReading?) -> UnifiedMapSelfBattery? {
        reading.map { UnifiedMapSelfBattery(level: $0.level, charging: $0.charging) }
    }

    var tone: Tone {
        if charging { return .charging }
        if level <= BatteryContract.criticalThreshold { return .critical }
        return level <= BatteryContract.lowThreshold ? .low : .normal
    }

    var systemImage: String {
        guard !charging else { return "battery.100percent.bolt" }
        let steps: [(floor: Int, symbol: String)] = [(88, "battery.100"), (63, "battery.75"), (38, "battery.50"),
                                                      (13, "battery.25")]
        return steps.first { level >= $0.floor }?.symbol ?? "battery.0"
    }

    func percent(locale: Locale) -> String {
        (Double(level) / 100).formatted(.percent.precision(.fractionLength(0)).locale(locale))
    }
}
