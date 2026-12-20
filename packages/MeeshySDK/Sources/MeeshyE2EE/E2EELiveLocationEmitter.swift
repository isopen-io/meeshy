import Foundation

/// L'ÉMETTEUR d'un point (#24660), miroir de `quantizeE2EELiveLocationPoint`, `padE2EELiveLocationPoint` et
/// `prepareE2EELiveLocationPoint`.
///
/// Le palier de 512 octets ne tient pas à la précision d'un double (un point réaliste fait 524 octets) : l'émetteur
/// QUANTIFIE d'abord — coordonnées à 7 décimales (1,1 cm à l'équateur), précision, altitude, vitesse et cap à 1,
/// égalités LOIN de zéro, `-0` écrit `0`, cap ramené dans [0, 360). Une mesure que `CLLocation` rend comme
/// sentinelle (`-1` pour une vitesse, un cap ou une précision invalides), non finie, ou d'une magnitude d'au moins
/// 1e9, tombe SEULE : la position reste.
///
/// La règle est celle de l'émetteur seul : un destinataire lit le JSON, il ne le réécrit pas.
public enum E2EELiveLocationEmitter {
    public static let coordinateDecimals = 7
    public static let measureDecimals = 1
    public static let measureMagnitudeMax = 1e9

    /// Le point quantifié. Lève si la POSITION elle-même, la fenêtre, l'en-tête ou l'état du téléphone sortent du
    /// contrat : jamais un point hors contrat publié.
    public static func quantized(_ point: E2EELiveLocationPoint) throws -> E2EELiveLocationPoint {
        let quantized = E2EELiveLocationPoint(
            header: point.header, shareId: point.shareId, seq: point.seq, window: point.window,
            latitude: rounded(point.latitude, decimals: coordinateDecimals),
            longitude: rounded(point.longitude, decimals: coordinateDecimals),
            accuracy: magnitude(point.accuracy),
            altitude: measure(point.altitude),
            speed: magnitude(point.speed),
            heading: turn(point.heading),
            device: point.device
        )
        guard quantized.holdsContract else { throw E2EELiveLocationError.outsideContract }
        return quantized
    }

    /// Le clair qu'une Sender Key scelle : EXACTEMENT `paddedPointBytes` octets, le JSON canonique suivi d'espaces.
    /// Lève au-delà du palier et sur tout point hors contrat : jamais un point tronqué. Quantifier d'abord.
    public static func padded(_ point: E2EELiveLocationPoint) throws -> Data {
        let json = try E2EELiveLocationSignal.point(point).encoded()
        let tier = E2EELiveLocationContract.paddedPointBytes
        guard json.count <= tier else { throw E2EELiveLocationError.overTheTier(bytes: json.count) }
        return json + Data(repeating: 0x20, count: tier - json.count)
    }

    /// L'ENTRÉE UNIQUE de l'émetteur : quantifie puis remplit, ou `nil` quand ce point ne peut pas partir. Sur `nil`,
    /// l'émetteur SAUTE ce point et garde son partage : un point manqué se rattrape au suivant.
    public static func prepared(_ point: E2EELiveLocationPoint) -> Data? {
        try? padded(quantized(point))
    }

    /// Arrondi au plus proche, les égalités LOIN de zéro ; `-0` s'écrit `0`.
    static func rounded(_ value: Double, decimals: Int) -> Double {
        let factor = (0..<decimals).reduce(1.0) { power, _ in power * 10 }
        let sign: Double = value < 0 ? -1 : 1
        let result = sign * (abs(value) * factor).rounded(.toNearestOrAwayFromZero) / factor
        return result == 0 ? 0 : result
    }

    /// Une mesure non finie, ou hors de toute magnitude physique, tombe seule.
    private static func measure(_ value: Double?) -> Double? {
        guard let value, value.isFinite, abs(value) < measureMagnitudeMax else { return nil }
        return rounded(value, decimals: measureDecimals)
    }

    /// Une mesure qui ne peut pas être négative (précision, vitesse) : une valeur négative est une sentinelle.
    private static func magnitude(_ value: Double?) -> Double? {
        guard let value, !(value < 0) else { return nil }
        return measure(value)
    }

    /// Un cap négatif tombe ; au-delà d'un tour, il se ramène dans [0, 360) avant et après l'arrondi.
    private static func turn(_ heading: Double?) -> Double? {
        guard let heading else { return nil }
        let reduced = heading.isFinite ? heading.truncatingRemainder(dividingBy: 360) : heading
        guard let rounded = magnitude(reduced) else { return nil }
        return rounded < 360 ? rounded : 0
    }
}
