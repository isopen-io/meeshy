import SwiftUI
import UIKit
import MeeshySDK

// MARK: - Le toucher d'une icône de la bande (#23188)

/// **Ce que fait le toucher de l'icône d'un champ**, hors de la feuille : elle
/// lui remet ses liaisons et ce qu'elle sait ; il relit l'appareil, rend le
/// message à la zone de saisie, ouvre la carte, mesure la distance jusqu'à la
/// destination posée et interroge la source météo. Rien ne se lit avant le
/// geste : la position n'est demandée que pour la distance ou la météo.
struct StickerInstantFetcher {
    @Binding var band: StickerInstantBand
    /// Le message que la famille Texte tient ; vide, la bande montre la zone de saisie.
    @Binding var message: String
    @Binding var showsMap: Bool
    let place: SharedPlace?
    let draft: String
    let map: Bool
    let nearby: StickerNearbyPlacesProvider?
    let weather: (any StickerWeatherProviding)?
    let now: () -> Date

    var fetchable: Set<StickerInstantData> {
        StickerInstantFetch.fetchable(map: map, weather: weather != nil)
    }

    /// Ce que l'appareil sait remplir à `date`.
    func device(at date: Date) -> StickerInstantValues {
        band.device(at: date, place: place, draft: draft, model: UIDevice.current.model)
    }

    func fetch(_ datum: StickerInstantData) {
        switch StickerInstantFetch.of(datum, map: map, weather: weather != nil) {
        case .exact:
            var next = band
            next.battery = .current()
            band = next.refreshing(datum, from: next.device(at: now(), place: place, draft: draft,
                                                            model: UIDevice.current.model))
        case .message:
            message = ""
        case .place, .destination:
            band.measuresDistance = datum == .distance
            showsMap = true
        case .weather:
            readWeather()
        case nil:
            break
        }
    }

    /// La carte a rendu la destination de « Distance de » : la distance se
    /// calcule depuis le lieu, sinon depuis la position de l'appareil.
    func measure(to destination: SharedPlace) {
        Task {
            let origin = await origin()
            band = band.measuring(to: destination, from: origin)
        }
    }

    private func readWeather() {
        guard let weather else { return }
        Task {
            guard let here = await origin(),
                  let reading = await weather.reading(latitude: here.latitude, longitude: here.longitude) else { return }
            band = band.weathered(reading)
        }
    }

    /// Où l'on est : le lieu choisi, sinon le plus proche que l'appareil trouve.
    private func origin() async -> SharedPlace? {
        if let place { return place }
        return await nearby?.nearby().first
    }
}
