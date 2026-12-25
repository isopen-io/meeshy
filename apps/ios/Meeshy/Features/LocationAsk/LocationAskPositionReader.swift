import CoreLocation
import Foundation
import MeeshySDK

/// Ce que l'appareil permet de lire de ma position.
nonisolated enum LocationAskPermission: Sendable, Equatable {
    case granted
    /// Jamais demandée : « Oui » la demande, et attend la décision.
    case undetermined
    /// Refusée ou restreinte : seul l'app Réglages la rouvre.
    case denied
}

/// La lecture PONCTUELLE de ma position exacte pour « Tu es où ? » (#23175) : une seule mesure, au premier plan, jamais
/// de suivi. `nil` quand l'appareil ne la donne pas.
@MainActor
protocol LocationAskPositionReading: AnyObject {
    var permission: LocationAskPermission { get }
    func readPosition() async -> LocationAskPosition?
    /// La dernière position connue de l'appareil si elle a au plus cet âge : rien n'est demandé, rien n'est attendu.
    func knownPosition(within age: TimeInterval) -> LocationAskPosition?
}

extension LocationAskPositionReading {
    func knownPosition(within age: TimeInterval) -> LocationAskPosition? { nil }
}

/// La lecture réelle, en précision MAXIMALE (la décision du porteur est « exacte »). Elle vit sur le fil principal, où
/// `CLLocationManager` naît et rappelle son délégué : les attentes s'y reprennent UNE fois, sans verrou.
final class LocationAskPositionReader: NSObject, LocationAskPositionReading {
    static let shared = LocationAskPositionReader()

    /// Une mesure déjà connue sert si elle a moins d'une minute et une précision d'au plus 100 m.
    nonisolated static let freshness: TimeInterval = 60
    nonisolated static let acceptableAccuracy: CLLocationAccuracy = 100

    private let manager = CLLocationManager()
    private var waiters: [CheckedContinuation<CLLocation?, Never>] = []

    nonisolated deinit {}

    override init() {
        super.init()
        manager.desiredAccuracy = kCLLocationAccuracyBest
    }

    var permission: LocationAskPermission {
        Self.permission(of: manager.authorizationStatus)
    }

    nonisolated static func permission(of status: CLAuthorizationStatus) -> LocationAskPermission {
        switch status {
        case .authorizedAlways, .authorizedWhenInUse: return .granted
        case .notDetermined: return .undetermined
        default: return .denied
        }
    }

    func readPosition() async -> LocationAskPosition? {
        if let known = manager.location, Self.isUsable(known, now: Date()) { return Self.position(of: known) }
        if manager.delegate == nil { manager.delegate = self }
        guard permission != .denied else { return nil }
        let location: CLLocation? = await withCheckedContinuation { continuation in
            waiters.append(continuation)
            guard waiters.count == 1 else { return }
            if permission == .granted {
                manager.requestLocation()
            } else {
                manager.requestWhenInUseAuthorization()
            }
        }
        return location.flatMap(Self.position(of:))
    }

    func knownPosition(within age: TimeInterval) -> LocationAskPosition? {
        guard permission == .granted, let known = manager.location, known.horizontalAccuracy >= 0,
              Date().timeIntervalSince(known.timestamp) <= age else { return nil }
        return Self.position(of: known)
    }

    nonisolated static func isUsable(_ location: CLLocation, now: Date) -> Bool {
        location.horizontalAccuracy >= 0
            && location.horizontalAccuracy <= acceptableAccuracy
            && now.timeIntervalSince(location.timestamp) <= freshness
    }

    nonisolated static func position(of location: CLLocation) -> LocationAskPosition? {
        LocationAskPosition(latitude: location.coordinate.latitude, longitude: location.coordinate.longitude,
                            accuracy: location.horizontalAccuracy >= 0 ? location.horizontalAccuracy : nil,
                            measuredAt: location.timestamp)
    }

    fileprivate func resume(with location: CLLocation?) {
        let released = waiters
        waiters = []
        released.forEach { $0.resume(returning: location) }
    }

    fileprivate func authorizationChanged() {
        switch permission {
        case .granted: if !waiters.isEmpty { manager.requestLocation() }
        case .denied: resume(with: nil)
        case .undetermined: break
        }
    }
}

extension LocationAskPositionReader: CLLocationManagerDelegate {
    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let last = locations.last
        MainActor.assumeIsolated { resume(with: last) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        MainActor.assumeIsolated { resume(with: nil) }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated { authorizationChanged() }
    }
}
