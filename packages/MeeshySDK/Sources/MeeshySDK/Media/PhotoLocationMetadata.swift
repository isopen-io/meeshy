import CoreLocation
import Foundation
import ImageIO

/// **Où une photo prise dans Meeshy a été prise** (OPUS-13).
///
/// Décision de Jacques (OPUS-13) : la copie qui rejoint Photos garde la position
/// PRÉCISE ; à l'envoi, la position est réduite selon le réglage de précision
/// du lieu de l'utilisateur, le même que celui des publications, jusqu'à rien.
///
/// `AVCapturePhotoOutput` n'écrit jamais de GPS : l'app le pose elle-même dans
/// les réglages de la prise (`AVCapturePhotoSettings.metadata`), et la prise
/// le porte ensuite dans ses octets — l'original de Photos comme la copie
/// d'envoi, que `OutgoingImagePreparer` réduit ou vide selon la politique.
public enum PhotoLocationMetadata {

    /// Le dictionnaire EXIF GPS d'une position : latitude et longitude en
    /// valeur absolue avec leur hémisphère, altitude, erreur horizontale, et
    /// l'heure UTC du relevé.
    public static func gps(latitude: Double, longitude: Double, altitude: Double?,
                           horizontalAccuracy: Double?, timestamp: Date) -> [CFString: Any] {
        var gps: [CFString: Any] = [
            kCGImagePropertyGPSLatitude: abs(latitude),
            kCGImagePropertyGPSLatitudeRef: latitude < 0 ? "S" : "N",
            kCGImagePropertyGPSLongitude: abs(longitude),
            kCGImagePropertyGPSLongitudeRef: longitude < 0 ? "W" : "E",
            kCGImagePropertyGPSDateStamp: stamp(timestamp, format: "yyyy:MM:dd"),
            kCGImagePropertyGPSTimeStamp: stamp(timestamp, format: "HH:mm:ss.SS"),
        ]
        if let altitude {
            gps[kCGImagePropertyGPSAltitude] = abs(altitude)
            gps[kCGImagePropertyGPSAltitudeRef] = altitude < 0 ? 1 : 0
        }
        if let horizontalAccuracy, horizontalAccuracy >= 0 {
            gps[kCGImagePropertyGPSHPositioningError] = horizontalAccuracy
        }
        return gps
    }

    /// Ce qu'on donne à `AVCapturePhotoSettings.metadata` : le dictionnaire GPS
    /// sous sa clé, aux clés `String` que les réglages de la prise attendent.
    public static func captureMetadata(_ gps: [CFString: Any]) -> [String: Any] {
        guard !gps.isEmpty else { return [:] }
        let keyed = Dictionary(uniqueKeysWithValues: gps.map { ($0.key as String, $0.value) })
        return [kCGImagePropertyGPSDictionary as String: keyed]
    }

    /// **La position réduite à `decimalPlaces` décimales** : latitude et longitude
    /// arrondies, leur hémisphère, RIEN d'autre — l'altitude, la direction, la
    /// vitesse ou l'erreur annoncée situeraient plus finement que l'arrondi.
    /// `nil` si le dictionnaire ne porte pas de position lisible.
    public static func rounded(_ gps: [CFString: Any], decimalPlaces: Int) -> [CFString: Any]? {
        guard let latitude = signed(gps, value: kCGImagePropertyGPSLatitude, ref: kCGImagePropertyGPSLatitudeRef, negative: "S"),
              let longitude = signed(gps, value: kCGImagePropertyGPSLongitude, ref: kCGImagePropertyGPSLongitudeRef, negative: "W")
        else { return nil }
        let lat = round(latitude, to: decimalPlaces)
        let long = round(longitude, to: decimalPlaces)
        return [
            kCGImagePropertyGPSLatitude: abs(lat),
            kCGImagePropertyGPSLatitudeRef: lat < 0 ? "S" : "N",
            kCGImagePropertyGPSLongitude: abs(long),
            kCGImagePropertyGPSLongitudeRef: long < 0 ? "W" : "E",
        ]
    }

    /// La position portée par un dictionnaire GPS, signée ; `nil` sans latitude
    /// ou longitude lisible.
    public static func coordinate(in gps: [CFString: Any]) -> CLLocationCoordinate2D? {
        guard let latitude = signed(gps, value: kCGImagePropertyGPSLatitude, ref: kCGImagePropertyGPSLatitudeRef, negative: "S"),
              let longitude = signed(gps, value: kCGImagePropertyGPSLongitude, ref: kCGImagePropertyGPSLongitudeRef, negative: "W")
        else { return nil }
        let coordinate = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        return CLLocationCoordinate2DIsValid(coordinate) ? coordinate : nil
    }

    /// La position d'une image encodée, pour l'asset Photos qui la reçoit.
    public static func location(in data: Data) -> CLLocation? {
        CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary)
            .flatMap(location(in:))
    }

    /// La position d'un fichier image, pour l'asset Photos qui le reçoit.
    public static func location(ofFileAt url: URL) -> CLLocation? {
        CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary)
            .flatMap(location(in:))
    }

    private static func location(in source: CGImageSource) -> CLLocation? {
        guard CGImageSourceGetCount(source) > 0,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let gps = properties[kCGImagePropertyGPSDictionary] as? [CFString: Any],
              let coordinate = coordinate(in: gps) else { return nil }
        return CLLocation(latitude: coordinate.latitude, longitude: coordinate.longitude)
    }

    private static func signed(_ gps: [CFString: Any], value key: CFString, ref: CFString, negative: String) -> Double? {
        guard let magnitude = (gps[key] as? NSNumber)?.doubleValue ?? (gps[key] as? String).flatMap(Double.init),
              magnitude.isFinite else { return nil }
        let isNegative = (gps[ref] as? String)?.uppercased() == negative
        return isNegative ? -abs(magnitude) : abs(magnitude)
    }

    /// Même arrondi que `LocationPrecision.coarsen` : au plus proche, en
    /// s'éloignant de zéro, donc symétrique entre hémisphères.
    private static func round(_ value: Double, to places: Int) -> Double {
        let factor = pow(10.0, Double(max(places, 0)))
        return (value * factor).rounded() / factor
    }

    private static func stamp(_ date: Date, format: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = format
        return formatter.string(from: date)
    }
}

/// **Ce que l'envoi fait du lieu d'une photo** (OPUS-13).
///
/// Une seule lecture de deux réglages : « Conserver le lieu des photos »
/// (éteint par défaut, #11247) dit SI un lieu part ; la précision du lieu
/// (`LocationPrecision`, celle des publications) dit À QUEL GRAIN.
public enum OutgoingImageLocationTreatment: Sendable, Equatable {
    /// Aucun lieu ne part.
    case removed
    /// Latitude et longitude arrondies à ce nombre de décimales, rien d'autre.
    case rounded(decimalPlaces: Int)
    /// Le lieu de la prise, tel quel.
    case exact

    /// `decimalPlaces == nil` : la précision « exacte ».
    public static func resolve(keepsLocation: Bool, decimalPlaces: Int?) -> OutgoingImageLocationTreatment {
        guard keepsLocation else { return .removed }
        guard let decimalPlaces else { return .exact }
        return .rounded(decimalPlaces: max(decimalPlaces, 0))
    }
}

extension PhotoLibraryAssetRequest {
    /// **La position qu'une photo porte dans ses octets**, posée sur l'asset
    /// Photos qui la reçoit (OPUS-13) : la copie de Photos garde le lieu précis
    /// de la prise. `nil` pour une vidéo, des pixels seuls ou une photo sans GPS.
    public var embeddedLocation: CLLocation? {
        guard kind == .photo else { return nil }
        switch source {
        case .data(let data): return PhotoLocationMetadata.location(in: data)
        case .file(let url, _): return PhotoLocationMetadata.location(ofFileAt: url)
        case .pixels: return nil
        }
    }
}
