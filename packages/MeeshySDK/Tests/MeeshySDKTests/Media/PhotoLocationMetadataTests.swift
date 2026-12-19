import CoreGraphics
import CoreLocation
import Foundation
import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import MeeshySDK

/// OPUS-13 — une photo prise dans Meeshy porte son lieu dans Photos, précis ;
/// à l'envoi, il est retiré (défaut) ou réduit selon la précision du lieu.
final class PhotoLocationMetadataTests: XCTestCase {

    // MARK: - Le GPS de la prise

    func test_gps_southWest_writesMagnitudesAndHemispheres() {
        let date = Date(timeIntervalSince1970: 1_700_000_000) // 2023-11-14 22:13:20 UTC
        let gps = PhotoLocationMetadata.gps(latitude: -33.8678, longitude: -151.2073, altitude: -12,
                                            horizontalAccuracy: 8, timestamp: date)
        XCTAssertEqual(gps[kCGImagePropertyGPSLatitude] as? Double, 33.8678)
        XCTAssertEqual(gps[kCGImagePropertyGPSLatitudeRef] as? String, "S")
        XCTAssertEqual(gps[kCGImagePropertyGPSLongitude] as? Double, 151.2073)
        XCTAssertEqual(gps[kCGImagePropertyGPSLongitudeRef] as? String, "W")
        XCTAssertEqual(gps[kCGImagePropertyGPSAltitude] as? Double, 12)
        XCTAssertEqual(gps[kCGImagePropertyGPSAltitudeRef] as? Int, 1)
        XCTAssertEqual(gps[kCGImagePropertyGPSHPositioningError] as? Double, 8)
        XCTAssertEqual(gps[kCGImagePropertyGPSDateStamp] as? String, "2023:11:14")
        XCTAssertEqual(gps[kCGImagePropertyGPSTimeStamp] as? String, "22:13:20.00")
    }

    func test_gps_withoutAltitudeOrAccuracy_omitsThem() {
        let gps = PhotoLocationMetadata.gps(latitude: 48.8566, longitude: 2.3522, altitude: nil,
                                            horizontalAccuracy: -1, timestamp: Date())
        XCTAssertEqual(gps[kCGImagePropertyGPSLatitudeRef] as? String, "N")
        XCTAssertEqual(gps[kCGImagePropertyGPSLongitudeRef] as? String, "E")
        XCTAssertNil(gps[kCGImagePropertyGPSAltitude])
        XCTAssertNil(gps[kCGImagePropertyGPSHPositioningError])
    }

    func test_captureMetadata_keysTheGPSDictionaryForThePhotoSettings() throws {
        let gps = PhotoLocationMetadata.gps(latitude: 48.8566, longitude: 2.3522, altitude: nil,
                                            horizontalAccuracy: 5, timestamp: Date())
        let metadata = PhotoLocationMetadata.captureMetadata(gps)
        let keyed = try XCTUnwrap(metadata[kCGImagePropertyGPSDictionary as String] as? [String: Any])
        XCTAssertEqual(keyed[kCGImagePropertyGPSLatitude as String] as? Double, 48.8566)
        XCTAssertTrue(PhotoLocationMetadata.captureMetadata([:]).isEmpty, "sans position, la prise ne reçoit rien")
    }

    // MARK: - La réduction

    func test_rounded_keepsOnlyRoundedCoordinates() throws {
        let gps = PhotoLocationMetadata.gps(latitude: 48.8566, longitude: 2.3522, altitude: 35,
                                            horizontalAccuracy: 5, timestamp: Date())
        let rounded = try XCTUnwrap(PhotoLocationMetadata.rounded(gps, decimalPlaces: 2))
        XCTAssertEqual(try XCTUnwrap(rounded[kCGImagePropertyGPSLatitude] as? Double), 48.86, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(rounded[kCGImagePropertyGPSLongitude] as? Double), 2.35, accuracy: 1e-9)
        XCTAssertEqual(Set(rounded.keys), [kCGImagePropertyGPSLatitude, kCGImagePropertyGPSLatitudeRef,
                                           kCGImagePropertyGPSLongitude, kCGImagePropertyGPSLongitudeRef],
                       "ni altitude, ni heure, ni erreur annoncée : rien de plus fin que l'arrondi")
    }

    func test_rounded_isSymmetricAcrossHemispheres() throws {
        let south = [kCGImagePropertyGPSLatitude: 33.8678, kCGImagePropertyGPSLatitudeRef: "S",
                     kCGImagePropertyGPSLongitude: 151.2073, kCGImagePropertyGPSLongitudeRef: "E"] as [CFString: Any]
        let rounded = try XCTUnwrap(PhotoLocationMetadata.rounded(south, decimalPlaces: 1))
        XCTAssertEqual(try XCTUnwrap(rounded[kCGImagePropertyGPSLatitude] as? Double), 33.9, accuracy: 1e-9)
        XCTAssertEqual(rounded[kCGImagePropertyGPSLatitudeRef] as? String, "S")
        XCTAssertEqual(try XCTUnwrap(rounded[kCGImagePropertyGPSLongitude] as? Double), 151.2, accuracy: 1e-9)
    }

    func test_rounded_withoutCoordinates_isNil() {
        XCTAssertNil(PhotoLocationMetadata.rounded([kCGImagePropertyGPSAltitude: 12], decimalPlaces: 2))
    }

    func test_treatment_followsTheTwoSettings() {
        XCTAssertEqual(OutgoingImageLocationTreatment.resolve(keepsLocation: false, decimalPlaces: nil), .removed)
        XCTAssertEqual(OutgoingImageLocationTreatment.resolve(keepsLocation: false, decimalPlaces: 2), .removed,
                       "sans accord, aucun lieu ne part, quel que soit le grain")
        XCTAssertEqual(OutgoingImageLocationTreatment.resolve(keepsLocation: true, decimalPlaces: nil), .exact)
        XCTAssertEqual(OutgoingImageLocationTreatment.resolve(keepsLocation: true, decimalPlaces: 1), .rounded(decimalPlaces: 1))
        XCTAssertEqual(OutgoingImageLocationTreatment.resolve(keepsLocation: true,
                                                              decimalPlaces: LocationPrecision.city.decimalPlaces),
                       .rounded(decimalPlaces: 1), "« Ville » : ~10 km")
        XCTAssertEqual(OutgoingImageLocationTreatment.resolve(keepsLocation: true,
                                                              decimalPlaces: LocationPrecision.exact.decimalPlaces), .exact)
    }

    func test_heicConversion_keepsTheChosenGrain() {
        let policy = OutgoingImagePolicy(maxPixelDimension: 1200, compresses: false, quality: 0.6, keepsLocation: true,
                                         locationDecimalPlaces: 2)
        XCTAssertEqual(policy.forHEICConversion.locationTreatment, .rounded(decimalPlaces: 2))
    }

    // MARK: - La copie de Photos

    func test_assetRequest_photoWithGPS_carriesItsPreciseLocation() throws {
        let data = try Self.jpeg(gps: [kCGImagePropertyGPSLatitude: 48.8566, kCGImagePropertyGPSLatitudeRef: "N",
                                       kCGImagePropertyGPSLongitude: 2.3522, kCGImagePropertyGPSLongitudeRef: "W"])
        let request = PhotoLibraryAssetRequest(kind: .photo, source: .data(data), originalFileName: "IMG.jpg")
        let location = try XCTUnwrap(request.embeddedLocation)
        XCTAssertEqual(location.coordinate.latitude, 48.8566, accuracy: 1e-6)
        XCTAssertEqual(location.coordinate.longitude, -2.3522, accuracy: 1e-6)
    }

    func test_assetRequest_withoutGPS_orVideo_carriesNoLocation() throws {
        let plain = try Self.jpeg(gps: nil)
        XCTAssertNil(PhotoLibraryAssetRequest(kind: .photo, source: .data(plain), originalFileName: nil).embeddedLocation)
        let located = try Self.jpeg(gps: [kCGImagePropertyGPSLatitude: 1.0, kCGImagePropertyGPSLatitudeRef: "N",
                                          kCGImagePropertyGPSLongitude: 1.0, kCGImagePropertyGPSLongitudeRef: "E"])
        XCTAssertNil(PhotoLibraryAssetRequest(kind: .video, source: .data(located), originalFileName: nil).embeddedLocation)
    }

    private static func jpeg(gps: [CFString: Any]?) throws -> Data {
        let context = try XCTUnwrap(CGContext(data: nil, width: 16, height: 16, bitsPerComponent: 8, bytesPerRow: 0,
                                              space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(CGColor(red: 0.2, green: 0.4, blue: 0.6, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 16, height: 16))
        let image = try XCTUnwrap(context.makeImage())
        let data = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil))
        let properties: [CFString: Any] = gps.map { [kCGImagePropertyGPSDictionary: $0] } ?? [:]
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return data as Data
    }
}
