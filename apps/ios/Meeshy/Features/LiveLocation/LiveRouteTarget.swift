import CoreLocation
import Foundation
import MeeshySDK

// MARK: - La destination d'une route partie en direct (#23813)

/// Situe un lieu écrit : « Lyon » → ses coordonnées.
nonisolated protocol LiveDestinationLocating: Sendable {
    func target(of place: String) async -> StickerLiveTarget?
}

/// Le géocodeur du système.
nonisolated struct SystemLiveDestinationLocator: LiveDestinationLocating {
    func target(of place: String) async -> StickerLiveTarget? {
        guard let coordinate = try? await CLGeocoder().geocodeAddressString(place).first?.location?.coordinate
        else { return nil }
        return StickerLiveTarget(latitude: coordinate.latitude, longitude: coordinate.longitude)
    }
}

/// **Une route partie en direct vise le lieu qu'elle écrit** : à l'envoi, ce lieu est situé, et sa position
/// part dans l'emplacement `cible`. Chez le lecteur, la distance se recalcule de l'expéditeur jusqu'à elle,
/// tant qu'il partage sa position. L'auteur n'a rien à poser de plus que le nom du lieu ; un lieu introuvable,
/// ou trop long à trouver, laisse partir la route avec la distance saisie.
///
/// Dans une conversation chiffrée de bout en bout, rien n'est situé : le lieu écrit ne quitte pas l'appareil
/// vers le géocodeur, et le direct n'y existe pas (#13365).
enum LiveRouteTarget {
    /// Au-delà, la route part sans destination : l'envoi ne s'attarde pas sur le géocodeur.
    static let patience: Duration = .seconds(3)

    static func aimed(_ vivant: StickerVivant, slots: [String: String], isEndToEnd: Bool,
                      locator: LiveDestinationLocating = SystemLiveDestinationLocator(),
                      patience: Duration = patience) async -> [String: String] {
        guard !isEndToEnd, StickerLive.of(slots)?.datum == .distance, vivant.livable == .distance,
              StickerLiveTarget.of(slots) == nil,
              let place = StickerVivant.value(.lieu, in: slots),
              let target = await located(place, locator: locator, patience: patience)
        else { return slots }
        return slots.merging(target.slots) { written, _ in written }
    }

    /// Le géocodeur, borné par `patience` : la course du SDK rend la main à l'échéance même s'il reste sourd à
    /// l'annulation, et sa réponse tardive est ignorée.
    private static func located(_ place: String, locator: LiveDestinationLocating,
                                patience: Duration) async -> StickerLiveTarget? {
        await BoundedAsyncResolution.resolve({ await locator.target(of: place) }, timeout: patience)
    }
}
