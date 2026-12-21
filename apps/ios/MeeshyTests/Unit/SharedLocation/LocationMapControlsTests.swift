import XCTest
import CoreLocation
import MeeshySDK
@testable import Meeshy

/// Un seul jeu de contrôles de carte et une seule source de « ma position » (#24908) : le fond, « ma position » et la
/// boussole ont le même glyphe, le même nom et le même identifiant sur toutes les cartes.
@MainActor
final class LocationMapControlsTests: XCTestCase {

    // MARK: - Les glyphes

    func test_locate_isTheFilledPin_whenTheTapBringsMeBack() {
        XCTAssertEqual(LocationMapControlGlyph.locate(.away), "location.fill")
    }

    func test_locate_isTheOutlinePin_whenTheMapIsAlreadyOnMe() {
        XCTAssertEqual(LocationMapControlGlyph.locate(.onMe), "location")
    }

    func test_locate_isCrossedOut_whenTheAccessIsRefused() {
        XCTAssertEqual(LocationMapControlGlyph.locate(.refused), "location.slash")
    }

    func test_eachBackground_hasItsOwnGlyph() {
        let glyphs = UnifiedMapStyle.allCases.map(LocationMapControlGlyph.style)
        XCTAssertEqual(glyphs, ["map", "globe.europe.africa.fill", "mountain.2.fill"])
    }

    func test_compass_isTheNorthLine() {
        XCTAssertEqual(LocationMapControlGlyph.compass, "location.north.line")
    }

    func test_identifiers_areSharedByEveryMap_andDistinct() {
        let ids = [LocationMapControlID.style, LocationMapControlID.locate, LocationMapControlID.compass]
        XCTAssertEqual(Set(ids).count, 3)
        XCTAssertTrue(ids.allSatisfy { $0.hasPrefix("locationMap.control.") })
    }

    // MARK: - « Sur moi » (#24118)

    private func viewport(centeredAt latitude: Double, _ longitude: Double, span: Double = 0.03) -> LocationMapViewport {
        LocationMapViewport(centerLatitude: latitude, centerLongitude: longitude, latitudeDelta: span,
                            longitudeDelta: span, width: 390, height: 844)
    }

    func test_locateState_isOnMe_whenTheMapShowsMeCloseUp() {
        let state = LocationMapLocateState.make(isRefused: false, viewport: viewport(centeredAt: 48.8566, 2.3522),
                                                me: (latitude: 48.8566, longitude: 2.3522))
        XCTAssertEqual(state, .onMe)
    }

    func test_locateState_isAway_elsewhere_orTooFarOut_orWithoutPosition() {
        let me = (latitude: 48.8566, longitude: 2.3522)
        XCTAssertEqual(LocationMapLocateState.make(isRefused: false, viewport: viewport(centeredAt: 45.764, 4.8357), me: me), .away)
        XCTAssertEqual(LocationMapLocateState.make(isRefused: false, viewport: viewport(centeredAt: 48.8566, 2.3522, span: 20), me: me), .away)
        XCTAssertEqual(LocationMapLocateState.make(isRefused: false, viewport: viewport(centeredAt: 1, 1), me: nil), .away)
        XCTAssertEqual(LocationMapLocateState.make(isRefused: false, viewport: nil, me: me), .away)
    }

    func test_locateState_whenMyCardLiftsMeAboveTheCenter_stillCountsAsOnMe() {
        let state = LocationMapLocateState.make(isRefused: false, viewport: viewport(centeredAt: 48.8566, 2.3522),
                                                me: (latitude: 48.8566 + 0.004, longitude: 2.3522))
        XCTAssertEqual(state, .onMe)
    }

    // MARK: - Ce que VoiceOver entend

    func test_styleButton_saysTheCurrentBackground() {
        let said = UnifiedMapStyle.allCases.map { LocationMapControlCopy.style($0) }

        XCTAssertEqual(Set(said).count, UnifiedMapStyle.allCases.count)
        XCTAssertFalse(LocationMapControlCopy.style.isEmpty)
    }

    func test_locateButton_refused_saysSo() {
        XCTAssertNotEqual(LocationMapControlCopy.locate(.refused), LocationMapControlCopy.locate(.away))
        XCTAssertEqual(LocationMapControlCopy.locate(.onMe), LocationMapControlCopy.locate(.away))
    }

    func test_locateState_refusalWins() {
        let state = LocationMapLocateState.make(isRefused: true, viewport: viewport(centeredAt: 48.8566, 2.3522),
                                                me: (latitude: 48.8566, longitude: 2.3522))
        XCTAssertEqual(state, .refused)
    }

    // MARK: - Le fond se retient d'une carte à l'autre

    func test_styleMemory_cyclesTheBackground_andEveryMapReadsIt() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "LocationMapControlsTests.\(UUID().uuidString)"))
        let store = UnifiedMapDefaultsPreferences(defaults: defaults)

        let next = LocationMapStyleMemory.cycled(from: LocationMapStyleMemory.load(from: store), store: store)

        XCTAssertEqual(next, .satellite)
        XCTAssertEqual(LocationMapStyleMemory.load(from: UnifiedMapDefaultsPreferences(defaults: defaults)), .satellite)
    }

    // MARK: - Ma position : une source, jamais un gestionnaire jetable

    func test_lastKnown_readsTheSharedSource_whenTheFixIsLessThanAnHourOld() {
        let now = Date()
        let source = FakePositionSource(status: .authorizedWhenInUse, location: location(at: now.addingTimeInterval(-600)))

        let fix = LocationMapOwnPosition.lastKnown(from: source, now: now)

        XCTAssertEqual(fix?.latitude, 48.8566)
        XCTAssertEqual(fix?.longitude, 2.3522)
        XCTAssertEqual(fix?.accuracy, 12)
    }

    func test_lastKnown_isNil_whenTheFixIsOlderThanAnHour_orTheAccessIsNotGranted() {
        let now = Date()
        let old = FakePositionSource(status: .authorizedWhenInUse, location: location(at: now.addingTimeInterval(-3_700)))
        let denied = FakePositionSource(status: .denied, location: location(at: now))

        XCTAssertNil(LocationMapOwnPosition.lastKnown(from: old, now: now))
        XCTAssertNil(LocationMapOwnPosition.lastKnown(from: denied, now: now))
    }

    func test_lastKnownAnyAge_keepsItsInstant() {
        let then = Date(timeIntervalSince1970: 1_700_000_000)
        let source = FakePositionSource(status: .authorizedAlways, location: location(at: then))

        XCTAssertEqual(LocationMapOwnPosition.lastKnownAnyAge(from: source)?.at, then)
    }

    func test_locate_asksForTheAccess_onlyWhenItWasNeverAsked() async {
        let fresh = FakePositionSource(status: .notDetermined, location: nil, statusAfterPrompt: .authorizedWhenInUse,
                                       coordinate: CLLocationCoordinate2D(latitude: 45.764, longitude: 4.8357))
        let granted = FakePositionSource(status: .authorizedWhenInUse, location: nil,
                                         coordinate: CLLocationCoordinate2D(latitude: 45.764, longitude: 4.8357))

        let first = await LocationMapOwnPosition.locate(from: fresh)
        let second = await LocationMapOwnPosition.locate(from: granted)

        XCTAssertEqual(fresh.authorizationRequestCount, 1)
        XCTAssertEqual(granted.authorizationRequestCount, 0)
        XCTAssertEqual(first.fix?.latitude, 45.764)
        XCTAssertEqual(second.fix?.longitude, 4.8357)
        XCTAssertFalse(first.isRefused)
    }

    func test_locate_isRefused_whenTheAccessIsDenied_andAsksNothing() async {
        let denied = FakePositionSource(status: .denied, location: nil)

        let outcome = await LocationMapOwnPosition.locate(from: denied)

        XCTAssertTrue(outcome.isRefused)
        XCTAssertNil(outcome.fix)
        XCTAssertEqual(denied.authorizationRequestCount, 0)
        XCTAssertEqual(denied.fixRequestCount, 0)
    }

    // MARK: - Doubles

    private func location(at date: Date) -> CLLocation {
        CLLocation(coordinate: CLLocationCoordinate2D(latitude: 48.8566, longitude: 2.3522), altitude: 0,
                   horizontalAccuracy: 12, verticalAccuracy: -1, timestamp: date)
    }

    private final class FakePositionSource: NearbyLocationProviding, @unchecked Sendable {
        var authorizationStatus: CLAuthorizationStatus
        let lastLocation: CLLocation?
        let statusAfterPrompt: CLAuthorizationStatus?
        let coordinate: CLLocationCoordinate2D?
        private(set) var authorizationRequestCount = 0
        private(set) var fixRequestCount = 0

        init(status: CLAuthorizationStatus, location: CLLocation?, statusAfterPrompt: CLAuthorizationStatus? = nil,
             coordinate: CLLocationCoordinate2D? = nil) {
            self.authorizationStatus = status
            self.lastLocation = location
            self.statusAfterPrompt = statusAfterPrompt
            self.coordinate = coordinate
        }

        func requestAuthorization() {
            authorizationRequestCount += 1
            if let statusAfterPrompt { authorizationStatus = statusAfterPrompt }
        }

        func currentCoordinate() async -> CLLocationCoordinate2D? {
            fixRequestCount += 1
            return coordinate
        }
    }
}
