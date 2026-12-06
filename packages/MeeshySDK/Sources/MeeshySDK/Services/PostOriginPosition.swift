import Foundation

/// LA VILLE D'ORIGINE D'UNE PUBLICATION — le champ `originPosition` de `POST /posts`
/// (`services/gateway/src/services/location/postOriginPosition.ts`, spec « ville des publications » § 1).
///
/// À la différence de `DiscoverabilityPrecision`, qui laisse le serveur seul arrondir une coordonnée que l'auteur a
/// choisi de montrer, l'ORIGINE est arrondie ICI, avant l'envoi : c'est la position de l'appareil, jointe sans geste de
/// l'auteur, et elle ne doit jamais quitter le téléphone plus fine que la ville. Le serveur ré-arrondit en défense ; ce
/// type ne fait que garantir que rien de plus fin ne part.
///
/// `city` et `countryCode` viennent du géocodage inverse de l'appareil ; ils sont facultatifs et bornés comme le
/// serveur les borne (une ville vide n'existe pas, un pays est un code ISO à deux lettres).
public struct PostOriginPosition: Codable, Sendable, Equatable, Hashable {
    /// La grille CITY : 0,1°.
    public static let gridDecimals = 1
    /// `MAX_CITY_LENGTH` du serveur.
    public static let cityMaxLength = 120

    public let latitude: Double
    public let longitude: Double
    public let city: String?
    public let countryCode: String?

    /// `nil` pour une coordonnée invalide. La coordonnée est ramenée à la cellule CITY (48.8973 → 48.9).
    public init?(latitude: Double, longitude: Double, city: String? = nil, countryCode: String? = nil) {
        guard latitude.isFinite, longitude.isFinite, (-90...90).contains(latitude), (-180...180).contains(longitude) else {
            return nil
        }
        self.latitude = Self.rounded(latitude)
        self.longitude = Self.rounded(longitude)
        self.city = Self.boundedCity(city)
        self.countryCode = Self.normalizedCountry(countryCode)
    }

    /// L'arrondi à la grille CITY, sans zéro négatif (-0.04 → 0).
    public static func rounded(_ degrees: Double) -> Double {
        let value = (degrees * 10).rounded() / 10
        return value == 0 ? 0 : value
    }

    static func boundedCity(_ value: String?) -> String? {
        guard let text = value?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return String(text.prefix(cityMaxLength))
    }

    static func normalizedCountry(_ value: String?) -> String? {
        guard let code = value?.trimmingCharacters(in: .whitespacesAndNewlines), code.count == 2,
              code.unicodeScalars.allSatisfy({ CharacterSet.letters.contains($0) && $0.isASCII }) else { return nil }
        return code.uppercased()
    }

    private enum CodingKeys: String, CodingKey { case latitude, longitude, city, countryCode }

    /// Une ligne d'outbox illisible ne fait pas échouer la publication : `PostOriginPosition?` décode alors `nil`
    /// côté porteur (voir `CreatePostPayload`) ; ici, une coordonnée hors bornes est refusée.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let value = PostOriginPosition(
            latitude: try c.decode(Double.self, forKey: .latitude),
            longitude: try c.decode(Double.self, forKey: .longitude),
            city: (try? c.decodeIfPresent(String.self, forKey: .city)) ?? nil,
            countryCode: (try? c.decodeIfPresent(String.self, forKey: .countryCode)) ?? nil
        ) else {
            throw DecodingError.dataCorruptedError(forKey: .latitude, in: c, debugDescription: "coordonnée invalide")
        }
        self = value
    }

    /// Les clés absentes n'existent pas : `null` n'est jamais écrit.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(latitude, forKey: .latitude)
        try c.encode(longitude, forKey: .longitude)
        try c.encodeIfPresent(city, forKey: .city)
        try c.encodeIfPresent(countryCode, forKey: .countryCode)
    }
}

/// `geoSource` d'une publication servie : le point de la carte vient du LIEU donné par l'auteur (précis), ou de la
/// VILLE d'origine (une zone). Absent sur les publications d'avant la ville : absent vaut `place`.
public enum PostGeoSource: String, Sendable, Equatable, Codable {
    case place = "PLACE"
    case origin = "ORIGIN"

    /// Une valeur inconnue ou absente se lit comme un lieu, ce que tout serveur d'avant servait.
    public init(served raw: String?) {
        self = raw.flatMap(PostGeoSource.init(rawValue:)) ?? .place
    }
}
