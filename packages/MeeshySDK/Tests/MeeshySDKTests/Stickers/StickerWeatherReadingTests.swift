import Foundation
import Testing
@testable import MeeshySDK

@Suite("Le temps qu'il fait, lu pour un Instant (#23188)")
struct StickerWeatherReadingTests {

    @Test("le code de temps de l'OMM se range sous les douze valeurs de la loi",
          arguments: [
              (0, StickerWeather.soleil), (2, .eclaircies), (3, .nuages), (45, .brouillard), (53, .pluie),
              (61, .pluie), (80, .pluie), (65, .deluge), (82, .deluge), (73, .neige), (86, .neige),
              (95, .orage), (96, .grele), (99, .grele),
          ])
    func wmoCodes(code: Int, expected: StickerWeather) {
        #expect(StickerWeather.of(wmoCode: code, celsius: 15, windKmh: 10) == expected)
    }

    @Test("la chaleur, le gel et le vent l'emportent sur un ciel sec, jamais sur une précipitation")
    func extremes() {
        #expect(StickerWeather.of(wmoCode: 0, celsius: 35, windKmh: 5) == .canicule)
        #expect(StickerWeather.of(wmoCode: 1, celsius: -5, windKmh: 5) == .gel)
        #expect(StickerWeather.of(wmoCode: 3, celsius: 12, windKmh: 62) == .vent)
        #expect(StickerWeather.of(wmoCode: 61, celsius: 35, windKmh: 70) == .pluie)
        #expect(StickerWeather.of(wmoCode: 71, celsius: -8, windKmh: 70) == .neige)
    }

    @Test("la position part arrondie au dixième de degré, sans aucun identifiant")
    func roundedPosition() throws {
        let url = try #require(StickerOpenMeteo.url(latitude: 48.8566, longitude: 2.3522))
        let items = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
        let query = Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
        #expect(url.host == "api.open-meteo.com")
        #expect(query["latitude"] == "48.9")
        #expect(query["longitude"] == "2.4")
        #expect(query["current"] == "temperature_2m,weather_code,wind_speed_10m")
        #expect(Set(query.keys) == ["latitude", "longitude", "current"])
    }

    @Test("une position du sud et de l'ouest garde son signe")
    func negativePosition() throws {
        let url = try #require(StickerOpenMeteo.url(latitude: -33.8688, longitude: -70.6483))
        #expect(url.absoluteString.contains("latitude=-33.9"))
        #expect(url.absoluteString.contains("longitude=-70.6"))
    }

    @Test("la réponse se lit : température et temps")
    func decodesTheAnswer() throws {
        let json = #"{"latitude":48.9,"current":{"time":"2026-12-10T12:00","temperature_2m":7.3,"weather_code":3,"wind_speed_10m":12.4}}"#
        let reading = try #require(StickerOpenMeteo.reading(from: Data(json.utf8)))
        #expect(reading == StickerWeatherReading(celsius: 7.3, weather: .nuages))
    }

    @Test("une réponse incomplète ne rend rien plutôt qu'un temps inventé")
    func incompleteAnswer() {
        let json = #"{"current":{"temperature_2m":7.3}}"#
        #expect(StickerOpenMeteo.reading(from: Data(json.utf8)) == nil)
        #expect(StickerOpenMeteo.reading(from: Data("pas du json".utf8)) == nil)
    }
}
