import Foundation

// MARK: - Le temps qu'il fait là où l'on est (#23188)

/// **Ce qu'une source météo rend pour une position** : la température en degrés
/// Celsius et le temps, rangé sous les douze valeurs de la loi du moment
/// (`StickerWeather`). L'affichage choisit l'unité de l'auteur.
public struct StickerWeatherReading: Equatable, Sendable {
    public let celsius: Double
    public let weather: StickerWeather

    public init(celsius: Double, weather: StickerWeather) {
        self.celsius = celsius
        self.weather = weather
    }
}

/// Une source météo. Elle ne lit la position que lorsque l'auteur le demande.
public protocol StickerWeatherProviding: Sendable {
    func reading(latitude: Double, longitude: Double) async -> StickerWeatherReading?
}

extension StickerWeather {
    /// **Le code de temps présent de l'OMM (table 4677, sous-ensemble des
    /// services ouverts) rangé sous les douze valeurs de la loi.** La chaleur, le
    /// gel et le vent l'emportent sur un ciel sans précipitation : un grand soleil
    /// à 35 °C est une canicule, un ciel clair à −4 °C un gel.
    public static func of(wmoCode code: Int, celsius: Double, windKmh: Double) -> StickerWeather {
        if let falling = falling(code) { return falling }
        if celsius >= 32 { return .canicule }
        if celsius <= -2 { return .gel }
        if windKmh >= 50 { return .vent }
        switch code {
        case 0: return .soleil
        case 1, 2: return .eclaircies
        default: return .nuages
        }
    }

    private static func falling(_ code: Int) -> StickerWeather? {
        switch code {
        case 45, 48: .brouillard
        case 65, 67, 82: .deluge
        case 51...57, 61...64, 66, 80, 81: .pluie
        case 71...77, 85, 86: .neige
        case 96, 99: .grele
        case 95: .orage
        default: nil
        }
    }
}

// MARK: - Open-Meteo

/// **Open-Meteo** : service ouvert, sans compte ni clé. La position part
/// ARRONDIE au dixième de degré (une dizaine de kilomètres) : assez pour le
/// temps qu'il fait, trop peu pour une adresse. Aucun identifiant, aucun cookie.
public struct StickerOpenMeteo: StickerWeatherProviding {
    /// Une seule session pour l'app : en créer une par rendu les accumulerait.
    public static let shared = StickerOpenMeteo()

    private let session: URLSession

    public init(session: URLSession = URLSession(configuration: .ephemeral)) {
        self.session = session
    }

    public func reading(latitude: Double, longitude: Double) async -> StickerWeatherReading? {
        guard let url = Self.url(latitude: latitude, longitude: longitude),
              let answer = try? await session.data(from: url),
              (answer.1 as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return Self.reading(from: answer.0)
    }

    /// L'adresse demandée, position arrondie au dixième de degré.
    public static func url(latitude: Double, longitude: Double) -> URL? {
        var components = URLComponents(string: "https://api.open-meteo.com/v1/forecast")
        components?.queryItems = [
            URLQueryItem(name: "latitude", value: rounded(latitude)),
            URLQueryItem(name: "longitude", value: rounded(longitude)),
            URLQueryItem(name: "current", value: "temperature_2m,weather_code,wind_speed_10m"),
        ]
        return components?.url
    }

    /// La réponse lue ; `nil` dès qu'un des trois champs manque.
    public static func reading(from data: Data) -> StickerWeatherReading? {
        guard let current = try? JSONDecoder().decode(Response.self, from: data).current else { return nil }
        return StickerWeatherReading(
            celsius: current.temperature,
            weather: .of(wmoCode: current.code, celsius: current.temperature, windKmh: current.wind)
        )
    }

    private static func rounded(_ degrees: Double) -> String {
        String(format: "%.1f", locale: Locale(identifier: "en_US_POSIX"), (degrees * 10).rounded() / 10)
    }

    private struct Response: Decodable {
        let current: Current
    }

    private struct Current: Decodable {
        let temperature: Double
        let code: Int
        let wind: Double

        enum CodingKeys: String, CodingKey {
            case temperature = "temperature_2m"
            case code = "weather_code"
            case wind = "wind_speed_10m"
        }
    }
}
