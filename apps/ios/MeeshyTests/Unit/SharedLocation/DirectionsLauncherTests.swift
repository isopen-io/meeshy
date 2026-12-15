import XCTest
@testable import Meeshy

/// L'itinéraire part dans l'app de navigation CHOISIE (#24045) : seules celles que l'appareil confirme s'offrent, une
/// seule ouvre aussitôt, plusieurs se choisissent, et chacune reçoit la position telle qu'elle est servie.
@MainActor
final class DirectionsLauncherTests: XCTestCase {

    private let bastille = DirectionsDestination(latitude: 48.853, longitude: 2.3692, name: "Awa")

    private func makeSUT(installed: Set<String>) -> MockDirectionsLauncher {
        MockDirectionsLauncher(installedSchemes: installed)
    }

    // MARK: - Ce que l'appareil confirme

    func test_available_onlyAppleMapsInstalled_offersAppleMapsAlone() {
        let sut = makeSUT(installed: ["maps"])

        XCTAssertEqual(sut.available(), [.appleMaps])
    }

    func test_available_everyAppInstalled_keepsTheOfferOrder() {
        let sut = makeSUT(installed: ["waze", "maps", "comgooglemaps"])

        XCTAssertEqual(sut.available(), [.appleMaps, .googleMaps, .waze])
    }

    func test_available_appNotConfirmed_isNotOffered() {
        let sut = makeSUT(installed: ["maps", "waze"])

        XCTAssertEqual(sut.available(), [.appleMaps, .waze], "Google Maps n'est pas confirmé : il ne s'offre pas")
    }

    func test_probe_everyAppAsksItsOwnScheme() {
        XCTAssertEqual(DirectionsApp.allCases.map { $0.probe?.scheme }, ["maps", "comgooglemaps", "waze"])
    }

    // MARK: - Ouvrir ou choisir

    func test_offer_singleApp_opensItDirectly() {
        XCTAssertEqual(makeSUT(installed: ["waze"]).offer(), .open(.waze))
    }

    func test_offer_severalApps_asksToChoose() {
        XCTAssertEqual(makeSUT(installed: ["maps", "comgooglemaps"]).offer(), .choose([.appleMaps, .googleMaps]))
    }

    func test_offer_nothingConfirmed_fallsBackToAppleMaps() {
        XCTAssertEqual(makeSUT(installed: []).offer(), .open(.appleMaps))
    }

    // MARK: - Les adresses

    func test_route_googleMaps_carriesTheDestination() {
        XCTAssertEqual(DirectionsApp.googleMaps.route(to: bastille)?.absoluteString,
                       "comgooglemaps://?daddr=48.853000,2.369200")
    }

    func test_route_waze_carriesTheDestinationAndNavigates() {
        XCTAssertEqual(DirectionsApp.waze.route(to: bastille)?.absoluteString,
                       "waze://?ll=48.853000,2.369200&navigate=yes")
    }

    func test_route_appleMaps_hasNoAddress_itOpensThroughMapKit() {
        XCTAssertNil(DirectionsApp.appleMaps.route(to: bastille))
    }

    func test_coordinates_nearZeroAndNegative_stayDecimal() {
        let gulf = DirectionsDestination(latitude: 0.00001, longitude: -0.5, name: "")

        XCTAssertEqual(gulf.coordinates, "0.000010,-0.500000", "jamais de notation scientifique ni de virgule décimale")
    }

    // MARK: - Lancer

    func test_launch_waze_opensItsAddress_andNotAppleMaps() {
        let sut = makeSUT(installed: ["maps", "waze"])

        sut.launch(.waze, to: bastille)

        XCTAssertEqual(sut.openedURLs.map(\.absoluteString), ["waze://?ll=48.853000,2.369200&navigate=yes"])
        XCTAssertTrue(sut.appleMapsDestinations.isEmpty)
    }

    func test_launch_appleMaps_goesThroughMapKitWithTheDestination() {
        let sut = makeSUT(installed: ["maps"])

        sut.launch(.appleMaps, to: bastille)

        XCTAssertEqual(sut.appleMapsDestinations, [bastille])
        XCTAssertTrue(sut.openedURLs.isEmpty)
    }

    // MARK: - Les noms et la déclaration

    func test_title_everyAppHasItsOwnName() {
        let titles = DirectionsApp.allCases.map(\.title)

        XCTAssertEqual(Set(titles).count, DirectionsApp.allCases.count)
        XCTAssertFalse(titles.contains(""))
    }

    func test_infoPlist_declaresEverySchemeTheAppAsksAbout() throws {
        let plist = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Info.plist")
        let root = try XCTUnwrap(try PropertyListSerialization.propertyList(from: Data(contentsOf: plist), format: nil)
            as? [String: Any])
        let declared = try XCTUnwrap(root["LSApplicationQueriesSchemes"] as? [String])

        XCTAssertEqual(Set(declared), Set(DirectionsApp.allCases.map(\.scheme)),
                       "un schéma non déclaré répond toujours « non installé »")
    }
}
