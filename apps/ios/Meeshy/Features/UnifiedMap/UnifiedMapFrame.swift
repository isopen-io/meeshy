import Foundation
import MeeshySDK

/// Une couche de la carte unifiée. Son nom est aussi le code que porte `LoadState.error` : la phrase d'échec
/// appartient à l'écran, pas au modèle.
nonisolated enum UnifiedMapLayer: String, Sendable {
    case people, publications
}

/// Le cadre que la carte montre : son centre et son rayon. Rien n'y est arrondi ; seule la clé de cache l'est.
nonisolated struct UnifiedMapFrame: Equatable, Sendable {
    let center: UnifiedMapPoint
    let radiusKm: Double

    private static let kilometersPerDegree = 111.32

    /// La maille que la passerelle sait servir pour ce rayon.
    var cellSize: NearbyDensityCellSize {
        NearbyDensityCellSize.forRadius(kilometers: NearbyDiscoveryQuery.clampedRadius(radiusKm))
    }

    /// La clé de la mémoire de session : quantifiée sur la maille, un micro-déplacement garde la même.
    var cacheKey: String {
        NearbyDiscoveryQuery.cacheKey(latitude: center.latitude, longitude: center.longitude, radiusKm: radiusKm)
    }

    /// L'emprise que le rattrapage des positions redemande ; `nil` quand le cadre n'en dessine pas une valide.
    var bounds: SharedLocationBounds? {
        let latitudeSpan = radiusKm / Self.kilometersPerDegree
        let narrowing = max(0.01, cos(center.latitude * .pi / 180))
        let longitudeSpan = radiusKm / (Self.kilometersPerDegree * narrowing)
        return SharedLocationBounds(
            minLongitude: max(-180, center.longitude - longitudeSpan),
            minLatitude: max(-90, center.latitude - latitudeSpan),
            maxLongitude: min(180, center.longitude + longitudeSpan),
            maxLatitude: min(90, center.latitude + latitudeSpan)
        )
    }
}

extension UnifiedMapFrame {
    /// Le cadre que la carte montre : son centre, et la moitié de sa plus grande étendue visible.
    init(viewport: LocationMapViewport) {
        let latitudeKm = viewport.visibleLatitudeDelta * Self.kilometersPerDegree
        let narrowing = max(0.01, cos(viewport.centerLatitude * .pi / 180))
        let longitudeKm = viewport.visibleLongitudeDelta * Self.kilometersPerDegree * narrowing
        self.init(center: UnifiedMapPoint(latitude: viewport.centerLatitude, longitude: viewport.centerLongitude),
                  radiusKm: max(latitudeKm, longitudeKm) / 2)
    }
}
