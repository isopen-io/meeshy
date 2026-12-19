import XCTest
import MeeshySDK
@testable import Meeshy

/// Le fond du sélecteur de lieu (#24906) : le réglage « Type de carte » se dessine sur la base commune, l'image
/// satellite sans noms comprise.
final class LocationPickerMapStyleTests: XCTestCase {

    func test_eachSetting_drawsItsBackgroundOnTheBase() {
        XCTAssertEqual(SharedMapStyle.standard.canvasStyle, .standard)
        XCTAssertEqual(SharedMapStyle.hybrid.canvasStyle, .satellite)
        XCTAssertEqual(SharedMapStyle.imagery.canvasStyle, .satellite)
    }

    func test_onlyTheImagery_hidesTheNames() {
        XCTAssertFalse(SharedMapStyle.standard.hidesLabels)
        XCTAssertFalse(SharedMapStyle.hybrid.hidesLabels)
        XCTAssertTrue(SharedMapStyle.imagery.hidesLabels)
    }
}
