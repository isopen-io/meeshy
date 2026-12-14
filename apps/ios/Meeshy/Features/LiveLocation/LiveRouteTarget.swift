import CoreLocation
import Foundation
import MeeshySDK

// MARK: - La destination d'une route partie en direct (#23813)

/// Situe un lieu écrit : « Lyon » → ses coordonnées.
nonisolated protocol LiveDestinationLocating: Sendable {
    func target(of place: String) async -> StickerLiveTarget?
}

/// Le géocodeur du système. Une recherche abandonnée s'annule chez lui aussi : l'appel async qu'il expose ne
/// relaie pas l'annulation de la tâche.
nonisolated struct SystemLiveDestinationLocator: LiveDestinationLocating {
    func target(of place: String) async -> StickerLiveTarget? {
        let geocoder = CLGeocoder()
        let placemarks = await withTaskCancellationHandler {
            try? await geocoder.geocodeAddressString(place)
        } onCancel: {
            geocoder.cancelGeocode()
        }
        guard let coordinate = placemarks?.first?.location?.coordinate else { return nil }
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

    /// Le premier des deux qui répond : le géocodeur, ou l'échéance. Ni l'un ni l'autre n'est ATTENDU par
    /// l'autre — une course structurée attendrait le géocodeur même après l'échéance, s'il reste sourd à
    /// l'annulation.
    private static func located(_ place: String, locator: LiveDestinationLocating,
                                patience: Duration) async -> StickerLiveTarget? {
        let (answers, answer) = AsyncStream<StickerLiveTarget?>.makeStream(bufferingPolicy: .bufferingOldest(1))
        let search = Task { answer.yield(await locator.target(of: place)) }
        let deadline = Task {
            // Annulée parce que la recherche a répondu, l'échéance ne vise rien.
            do { try await Task.sleep(for: patience) } catch { return }
            answer.yield(nil)
        }
        let first = await answers.first { _ in true } ?? nil
        answer.finish()
        search.cancel()
        deadline.cancel()
        return first
    }
}
