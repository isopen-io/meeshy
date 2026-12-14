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
enum LiveRouteTarget {
    /// Au-delà, la route part sans destination : l'envoi ne s'attarde pas sur le géocodeur.
    static let patience: Duration = .seconds(3)

    static func aimed(_ vivant: StickerVivant, slots: [String: String],
                      locator: LiveDestinationLocating = SystemLiveDestinationLocator(),
                      patience: Duration = patience) async -> [String: String] {
        guard StickerLive.of(slots)?.datum == .distance, vivant.livable == .distance,
              StickerLiveTarget.of(slots) == nil,
              let place = StickerVivant.value(.lieu, in: slots),
              let target = await located(place, locator: locator, patience: patience)
        else { return slots }
        return slots.merging(target.slots) { written, _ in written }
    }

    private static func located(_ place: String, locator: LiveDestinationLocating,
                                patience: Duration) async -> StickerLiveTarget? {
        await withTaskGroup(of: StickerLiveTarget?.self) { group in
            group.addTask { await locator.target(of: place) }
            group.addTask {
                // Annulé parce que le géocodeur a répondu, ou échu : dans les deux cas, ce bras ne vise rien.
                do { try await Task.sleep(for: patience) } catch { return nil }
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }
}
