import CoreLocation
import MeeshySDK

/// Ce que le toucher de « ma position » rend : où je suis, ou l'accès refusé.
nonisolated struct LocationMapLocateOutcome: Equatable, Sendable {
    let fix: SharedLocationFix?
    let isRefused: Bool
}

/// MA POSITION, pour toutes les cartes (#24908) : UNE source, le gestionnaire partagé `NearbyLocationProvider.shared`
/// que la carte unifiée lit déjà, jamais un `CLLocationManager` jetable. La lecture ne demande jamais l'autorisation ;
/// seul le toucher de « ma position » (`locate`) la demande, et seulement si elle n'a jamais été demandée.
enum LocationMapOwnPosition {
    /// Au-delà d'une heure, un relevé ne dit plus où je suis.
    static let freshness: TimeInterval = 3_600

    static var isAuthorized: Bool { isAuthorized(from: NearbyLocationProvider.shared) }

    static func isAuthorized(from source: NearbyLocationProviding) -> Bool {
        isGranted(source.authorizationStatus)
    }

    /// La DERNIÈRE position que l'appareil connaît, quel que soit son âge, et son instant (#20242) : le bloc héros de ma
    /// fiche la montre avec son heure plutôt que rien.
    static func lastKnownAnyAge(
        from source: NearbyLocationProviding = NearbyLocationProvider.shared
    ) -> (fix: SharedLocationFix, at: Date)? {
        guard isAuthorized(from: source), let location = source.lastLocation, let fix = fix(of: location) else { return nil }
        return (fix, location.timestamp)
    }

    static func lastKnown(from source: NearbyLocationProviding = NearbyLocationProvider.shared,
                          now: Date = Date()) -> SharedLocationFix? {
        guard isAuthorized(from: source), let location = source.lastLocation,
              now.timeIntervalSince(location.timestamp) < freshness else { return nil }
        return fix(of: location)
    }

    /// Le toucher de « ma position » : demande l'accès s'il n'a jamais été demandé, puis attend un relevé.
    static func locate(from source: NearbyLocationProviding = NearbyLocationProvider.shared) async -> LocationMapLocateOutcome {
        if source.authorizationStatus == .notDetermined { source.requestAuthorization() }
        guard isGranted(source.authorizationStatus) || source.authorizationStatus == .notDetermined else {
            return LocationMapLocateOutcome(fix: nil, isRefused: true)
        }
        let coordinate = await source.currentCoordinate()
        let granted = isGranted(source.authorizationStatus)
        guard granted, let coordinate else { return LocationMapLocateOutcome(fix: nil, isRefused: !granted) }
        let fix = SharedLocationFix(latitude: coordinate.latitude, longitude: coordinate.longitude,
                                    accuracy: source.lastLocation?.horizontalAccuracy)
        return LocationMapLocateOutcome(fix: fix, isRefused: false)
    }

    private static func isGranted(_ status: CLAuthorizationStatus) -> Bool {
        status == .authorizedWhenInUse || status == .authorizedAlways
    }

    private static func fix(of location: CLLocation) -> SharedLocationFix? {
        SharedLocationFix(latitude: location.coordinate.latitude, longitude: location.coordinate.longitude,
                          accuracy: location.horizontalAccuracy)
    }
}
