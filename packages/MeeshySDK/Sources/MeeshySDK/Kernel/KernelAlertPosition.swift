import Foundation

/// Où est l'appareil pendant un essai (#22777) : jointe à la requête quand son propriétaire y a consenti, pour le courriel
/// d'alerte seul. Ni écrite sur l'appareil, ni journalisée.
public struct KernelAlertPosition: Encodable, Sendable, Equatable {
    public let latitude: Double
    public let longitude: Double
    /// En mètres ; absente si l'appareil ne la garantit pas.
    public let accuracy: Double?

    public init(latitude: Double, longitude: Double, accuracy: Double?) {
        self.latitude = latitude
        self.longitude = longitude
        self.accuracy = accuracy
    }
}
