import XCTest
import AVFoundation
import CoreLocation
import ImageIO
import MeeshySDK
@testable import Meeshy

/// **Une photo du viseur porte son lieu, sans jamais le demander** (OPUS-13).
@MainActor
final class CameraCaptureLocationTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func fix(age: TimeInterval = 5, accuracy: Double = 10,
                     latitude: Double = 48.8566, longitude: Double = 2.3522) -> CameraCaptureFix {
        CameraCaptureFix(latitude: latitude, longitude: longitude, altitude: 35,
                         horizontalAccuracy: accuracy, timestamp: now.addingTimeInterval(-age))
    }

    // MARK: - L'accès : jamais demandé par le viseur

    func test_mayLocate_onlyWhenAccessIsAlreadyGranted() {
        XCTAssertTrue(CameraCaptureLocationRule.mayLocate(.authorizedWhenInUse))
        XCTAssertTrue(CameraCaptureLocationRule.mayLocate(.authorizedAlways))
        XCTAssertFalse(CameraCaptureLocationRule.mayLocate(.notDetermined), "jamais d'alerte sans un geste de l'utilisateur")
        XCTAssertFalse(CameraCaptureLocationRule.mayLocate(.denied))
        XCTAssertFalse(CameraCaptureLocationRule.mayLocate(.restricted))
    }

    func test_fixForCapture_withoutAccess_isNil_evenWithAFreshFix() {
        XCTAssertNil(CameraCaptureLocationRule.fixForCapture(status: .notDetermined, candidates: [fix()], now: now))
        XCTAssertNil(CameraCaptureLocationRule.fixForCapture(status: .denied, candidates: [fix()], now: now))
    }

    // MARK: - Le relevé : récent et valide

    func test_fixForCapture_takesTheMostRecentUsableFix() {
        let ancien = fix(age: 60, latitude: 1)
        let recent = fix(age: 2, latitude: 2)
        XCTAssertEqual(CameraCaptureLocationRule.fixForCapture(status: .authorizedWhenInUse,
                                                               candidates: [ancien, recent], now: now), recent)
    }

    func test_fixForCapture_staleOrInvalidFix_isNil() {
        XCTAssertNil(CameraCaptureLocationRule.fixForCapture(
            status: .authorizedWhenInUse, candidates: [fix(age: CameraCaptureLocationRule.freshness + 1)], now: now),
            "une photo ne dit pas un lieu où l'on était il y a longtemps")
        XCTAssertNil(CameraCaptureLocationRule.fixForCapture(
            status: .authorizedWhenInUse, candidates: [fix(accuracy: -1)], now: now))
        XCTAssertNil(CameraCaptureLocationRule.fixForCapture(
            status: .authorizedWhenInUse, candidates: [fix(latitude: 120)], now: now))
        XCTAssertNil(CameraCaptureLocationRule.fixForCapture(status: .authorizedWhenInUse, candidates: [], now: now))
    }

    // MARK: - Les réglages de la prise

    func test_photoMetadata_carriesThePreciseGPS() throws {
        let gps = try XCTUnwrap(fix(latitude: -33.8678, longitude: -151.2073)
            .photoMetadata[kCGImagePropertyGPSDictionary as String] as? [String: Any])
        XCTAssertEqual(gps[kCGImagePropertyGPSLatitude as String] as? Double, 33.8678)
        XCTAssertEqual(gps[kCGImagePropertyGPSLatitudeRef as String] as? String, "S")
        XCTAssertEqual(gps[kCGImagePropertyGPSLongitude as String] as? Double, 151.2073)
        XCTAssertEqual(gps[kCGImagePropertyGPSLongitudeRef as String] as? String, "W")
    }

    func test_settings_carryTheCaptureLocation_andNothingWithoutIt() throws {
        let avec = CameraPhotoTuning.settings(flash: .off, supportedFlashModes: [.off],
                                              outputMaxPhotoDimensions: CameraPhotoDimensions(width: 0, height: 0),
                                              formatMaxPhotoDimensions: [], metadata: fix().photoMetadata)
        XCTAssertNotNil(avec.metadata[kCGImagePropertyGPSDictionary as String], "AVCapturePhotoOutput n'écrit jamais de GPS : la prise le reçoit ici")
        let sans = CameraPhotoTuning.settings(flash: .off, supportedFlashModes: [.off],
                                              outputMaxPhotoDimensions: CameraPhotoDimensions(width: 0, height: 0),
                                              formatMaxPhotoDimensions: [])
        XCTAssertNil(sans.metadata[kCGImagePropertyGPSDictionary as String])
    }

    // MARK: - L'envoi : la précision du lieu des publications

    func test_outgoingPolicy_followsTheLocationPrecision() {
        let refuse = MediaContext.message.outgoingImagePolicy(compresses: false, qualityPercent: 80, keepsLocation: false,
                                                              locationDecimalPlaces: LocationPrecision.city.decimalPlaces)
        XCTAssertEqual(refuse.locationTreatment, .removed)
        let ville = MediaContext.message.outgoingImagePolicy(compresses: false, qualityPercent: 80, keepsLocation: true,
                                                             locationDecimalPlaces: LocationPrecision.city.decimalPlaces)
        XCTAssertEqual(ville.locationTreatment, .rounded(decimalPlaces: 1))
    }
}
