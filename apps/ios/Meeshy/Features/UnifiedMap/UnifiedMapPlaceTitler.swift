import Combine
import CoreLocation
import Foundation
import MeeshySDK

/// Ce qui nomme un point de la carte, grain par grain. `nil` : rien n'a répondu (hors ligne, quota, échec).
@MainActor
protocol UnifiedMapPlaceGeocoderProviding: AnyObject {
    func parts(latitude: Double, longitude: Double) async -> UnifiedMapPlaceParts?
}

/// Le géocodage inverse du système, dans la langue de l'app : les noms de lieu et de continent se lisent comme le reste
/// de l'interface.
@MainActor
final class UnifiedMapPlaceGeocoder: UnifiedMapPlaceGeocoderProviding {
    private let locale: Locale

    nonisolated deinit {}

    init(locale: Locale = Locale(identifier: Bundle.main.preferredLocalizations.first ?? "fr")) {
        self.locale = locale
    }

    func parts(latitude: Double, longitude: Double) async -> UnifiedMapPlaceParts? {
        let location = CLLocation(latitude: latitude, longitude: longitude)
        guard let placemark = try? await CLGeocoder().reverseGeocodeLocation(location, preferredLocale: locale).first
        else { return nil }
        let country = placemark.isoCountryCode
        return UnifiedMapPlaceParts(
            continent: UnifiedMapPlaceParts.continentName(isoCountryCode: country, locale: locale),
            country: placemark.country,
            region: placemark.administrativeArea ?? placemark.subAdministrativeArea,
            city: placemark.locality ?? placemark.subAdministrativeArea,
            district: placemark.subLocality,
            landmark: placemark.areasOfInterest?.first,
            street: UnifiedMapPlaceParts.street(name: placemark.thoroughfare, number: placemark.subThoroughfare,
                                                isoCountryCode: country),
            water: placemark.inlandWater ?? placemark.ocean
        )
    }
}

/// CE QUI TIENT LE TITRE DE LIEU À JOUR (#24074).
///
/// - Le cadre posé (`moved`) connu de la mémoire donne son titre dans le tour du geste.
/// - Sinon la demande part après le calme, sur le DERNIER cadre : un cadre plus récent annule l'attente du précédent,
///   et une réponse arrivée pour un cadre qui n'est plus le courant ne se publie pas.
/// - Sans réponse (hors ligne, échec, lieu sans nom), le dernier titre connu reste : jamais de vide, jamais d'attente
///   affichée.
/// - La mémoire est bornée : au-delà de `capacity` mailles, la plus ancienne sort.
@MainActor
final class UnifiedMapPlaceTitler: ObservableObject {
    static let calm: Duration = .milliseconds(400)
    static let capacity = 120

    @Published private(set) var title: UnifiedMapPlaceTitle?

    private let geocoder: any UnifiedMapPlaceGeocoderProviding
    private let calm: Duration
    private var known: [String: UnifiedMapPlaceParts] = [:]
    private var order: [String] = []
    private var generation = 0
    private(set) var pending: Task<Void, Never>?

    nonisolated deinit {}

    init(geocoder: (any UnifiedMapPlaceGeocoderProviding)? = nil, calm: Duration = UnifiedMapPlaceTitler.calm) {
        self.geocoder = geocoder ?? UnifiedMapPlaceGeocoder()
        self.calm = calm
    }

    /// Le cadre de la carte s'est posé.
    func moved(_ frame: UnifiedMapFrame) {
        pending?.cancel()
        pending = nil
        generation += 1
        let level = UnifiedMapPlaceTitle.level(radiusKm: frame.radiusKm)
        let key = UnifiedMapPlaceTitle.cacheKey(center: frame.center, level: level)
        if let parts = known[key] {
            publish(parts, radiusKm: frame.radiusKm)
            return
        }
        let generation = self.generation
        let calm = self.calm
        pending = Task { [weak self] in
            do {
                try await Task.sleep(for: calm)
            } catch {
                return
            }
            await self?.name(frame, key: key, generation: generation)
        }
    }

    private func name(_ frame: UnifiedMapFrame, key: String, generation: Int) async {
        guard generation == self.generation else { return }
        let parts = await geocoder.parts(latitude: frame.center.latitude, longitude: frame.center.longitude)
        guard let parts else { return }
        keep(parts, for: key)
        guard generation == self.generation else { return }
        publish(parts, radiusKm: frame.radiusKm)
    }

    private func keep(_ parts: UnifiedMapPlaceParts, for key: String) {
        if known[key] == nil { order.append(key) }
        known[key] = parts
        guard order.count > Self.capacity else { return }
        known.removeValue(forKey: order.removeFirst())
    }

    private func publish(_ parts: UnifiedMapPlaceParts, radiusKm: Double) {
        guard let resolved = UnifiedMapPlaceTitle.resolve(radiusKm: radiusKm, parts: parts), resolved != title else { return }
        title = resolved
    }
}
