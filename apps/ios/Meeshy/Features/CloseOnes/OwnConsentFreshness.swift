import Foundation

/// Quand mon accord d'émetteur a été LU sur le serveur (#26646). L'ouverture de la session et la première socket tombent
/// ensemble, et un bref passage en arrière-plan ne change pas un accord : on ne le relit alors qu'au-delà de la borne.
/// La passerelle refuse toute émission sans accord : un retrait fait ailleurs n'expose rien pendant ce temps.
struct OwnConsentFreshness {
    static let window: TimeInterval = 5 * 60

    private var readAt: Date?

    mutating func noteRead(at instant: Date) { readAt = instant }

    mutating func forget() { readAt = nil }

    func isStale(at instant: Date) -> Bool {
        guard let readAt else { return true }
        return abs(instant.timeIntervalSince(readAt)) >= Self.window
    }
}
