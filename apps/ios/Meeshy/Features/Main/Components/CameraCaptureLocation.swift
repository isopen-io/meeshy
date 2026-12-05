import CoreLocation
import Foundation
import MeeshySDK
import os

/// **La position d'une prise du viseur** (OPUS-13), en valeur : elle traverse
/// la file de la session sans y emporter un `CLLocation`.
nonisolated struct CameraCaptureFix: Sendable, Equatable {
    let latitude: Double
    let longitude: Double
    /// `nil` quand l'appareil ne garantit pas l'altitude.
    let altitude: Double?
    let horizontalAccuracy: Double
    let timestamp: Date

    init(latitude: Double, longitude: Double, altitude: Double?, horizontalAccuracy: Double, timestamp: Date) {
        self.latitude = latitude
        self.longitude = longitude
        self.altitude = altitude
        self.horizontalAccuracy = horizontalAccuracy
        self.timestamp = timestamp
    }

    init(_ location: CLLocation) {
        self.init(latitude: location.coordinate.latitude, longitude: location.coordinate.longitude,
                  altitude: location.verticalAccuracy >= 0 ? location.altitude : nil,
                  horizontalAccuracy: location.horizontalAccuracy, timestamp: location.timestamp)
    }

    /// Ce que reçoit `AVCapturePhotoSettings.metadata` : le GPS PRÉCIS, que la copie
    /// de Photos garde et que l'envoi retire ou arrondit (`OutgoingImagePreparer`).
    var photoMetadata: [String: Any] {
        PhotoLocationMetadata.captureMetadata(PhotoLocationMetadata.gps(
            latitude: latitude, longitude: longitude, altitude: altitude,
            horizontalAccuracy: horizontalAccuracy, timestamp: timestamp))
    }
}

/// **Quand une prise porte un lieu** (OPUS-13) : seulement si l'accès au lieu
/// est DÉJÀ accordé — le viseur ne le demande jamais, aucune alerte ne monte
/// sans un geste de l'utilisateur ailleurs (partage de position, publication) —
/// et seulement avec un relevé récent et valide : une photo ne dit pas un lieu
/// où l'on était il y a une heure.
nonisolated enum CameraCaptureLocationRule {
    /// Au-delà, le relevé ne dit plus où la photo est prise.
    static let freshness: TimeInterval = 120

    static func mayLocate(_ status: CLAuthorizationStatus) -> Bool {
        status == .authorizedWhenInUse || status == .authorizedAlways
    }

    static func isUsable(_ fix: CameraCaptureFix, now: Date) -> Bool {
        fix.horizontalAccuracy >= 0
            && abs(now.timeIntervalSince(fix.timestamp)) <= freshness
            && CLLocationCoordinate2DIsValid(CLLocationCoordinate2D(latitude: fix.latitude, longitude: fix.longitude))
    }

    /// Le relevé que la prise emporte : le plus récent des candidats, s'il est utilisable.
    static func fixForCapture(status: CLAuthorizationStatus, candidates: [CameraCaptureFix], now: Date) -> CameraCaptureFix? {
        guard mayLocate(status), let latest = candidates.max(by: { $0.timestamp < $1.timestamp }) else { return nil }
        return isUsable(latest, now: now) ? latest : nil
    }
}

/// **Le lieu du viseur** (OPUS-13) : suit l'appareil pendant que le viseur est
/// ouvert, si l'accès est déjà accordé, et rend la position au déclenchement.
///
/// `@MainActor` avec une deinit `nonisolated` (voir `SharedLocationFixSource`) :
/// le gestionnaire naît sur le main et y rappelle.
@MainActor
final class CameraCaptureLocation: NSObject, CLLocationManagerDelegate {
    nonisolated deinit {}

    static let shared = CameraCaptureLocation()

    private let manager = CLLocationManager()
    private var wantsToFollow = false
    private var latest: CameraCaptureFix?

    override init() {
        super.init()
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        manager.distanceFilter = 10
    }

    /// Le viseur s'ouvre. Jamais de demande d'accès ici.
    func follow() {
        wantsToFollow = true
        if manager.delegate == nil { manager.delegate = self }
        guard CameraCaptureLocationRule.mayLocate(manager.authorizationStatus) else { return }
        manager.startUpdatingLocation()
    }

    /// Le viseur se ferme : plus aucun relevé.
    func stopFollowing() {
        wantsToFollow = false
        manager.stopUpdatingLocation()
    }

    /// La position que la prise emporte maintenant, ou `nil`.
    func fixForCapture(now: Date = Date()) -> CameraCaptureFix? {
        CameraCaptureLocationRule.fixForCapture(
            status: manager.authorizationStatus,
            candidates: [latest, manager.location.map(CameraCaptureFix.init)].compactMap { $0 },
            now: now)
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let last = locations.last else { return }
        let fix = CameraCaptureFix(last)
        Task { @MainActor [weak self] in self?.latest = fix }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Logger.media.debug("camera capture location unavailable: \(error.localizedDescription, privacy: .public)")
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor [weak self] in self?.authorizationChanged(status) }
    }

    private func authorizationChanged(_ status: CLAuthorizationStatus) {
        guard CameraCaptureLocationRule.mayLocate(status) else {
            manager.stopUpdatingLocation()
            latest = nil
            return
        }
        if wantsToFollow { manager.startUpdatingLocation() }
    }
}
