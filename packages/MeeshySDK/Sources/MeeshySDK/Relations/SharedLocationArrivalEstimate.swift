import Foundation

/// L'ARRIVÉE QUI PART AVEC MA POSITION (#24709, contrat #24706) : `position.arrival = { etaSeconds, remainingMeters }`,
/// calculée sur MON appareil vers une destination qui ne voyage jamais. Le schéma de la passerelle veut deux ENTIERS
/// positifs bornés (`SHARED_LOCATION_ARRIVAL_*` de `packages/shared/types/shared-location-constants.ts`) : une fraction
/// ferait refuser TOUTE la mise à jour (`INVALID`), donc l'estimation s'arrondit et se plafonne ici, avant de partir.
public struct SharedLocationArrivalEstimate: Sendable, Equatable {
    /// `SHARED_LOCATION_ARRIVAL_ETA_MAX_SECONDS` : un jour.
    public static let maxEtaSeconds = 24 * 60 * 60

    public let etaSeconds: Int
    public let remainingMeters: Int

    /// `nil` : une estimation négative ou non finie ne part jamais.
    public init?(etaSeconds: Double, remainingMeters: Double) {
        guard etaSeconds.isFinite, remainingMeters.isFinite, etaSeconds >= 0, remainingMeters >= 0 else { return nil }
        self.etaSeconds = Int(min(etaSeconds, Double(Self.maxEtaSeconds)).rounded())
        self.remainingMeters = Int(min(remainingMeters, Double(SharedLocationArrival.maxRemainingMeters)).rounded())
    }

    /// La clé `arrival` de la position envoyée.
    public var wire: [String: Any] {
        ["etaSeconds": etaSeconds, "remainingMeters": remainingMeters]
    }
}
