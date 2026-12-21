import XCTest
import MeeshySDK
@testable import Meeshy

/// Le titre de lieu de la carte (#24074) : le grain se lit au rayon du cadre, un grain sans nom cède au plus large le
/// plus proche, et le teneur ne redemande ni ne vide jamais ce qu'il sait.
@MainActor
final class UnifiedMapPlaceTitleTests: XCTestCase {

    private func paris(district: String? = "Le Marais", landmark: String? = "Place des Vosges",
                       street: String? = "12 rue des Francs-Bourgeois") -> UnifiedMapPlaceParts {
        UnifiedMapPlaceParts(continent: "Europe", country: "France", region: "Île-de-France", city: "Paris",
                             district: district, landmark: landmark, street: street, water: nil)
    }

    private func frame(_ latitude: Double = 48.8566, radiusKm: Double) -> UnifiedMapFrame {
        UnifiedMapFrame(center: UnifiedMapPoint(latitude: latitude, longitude: 2.3522), radiusKm: radiusKm)
    }

    private func makeSUT(parts: UnifiedMapPlaceParts?) -> (sut: UnifiedMapPlaceTitler, geocoder: MockUnifiedMapPlaceGeocoder) {
        let geocoder = MockUnifiedMapPlaceGeocoder(partsResult: parts)
        return (UnifiedMapPlaceTitler(geocoder: geocoder, calm: .milliseconds(20)), geocoder)
    }

    // MARK: - Le grain selon le zoom

    func test_level_readsTheRadius_atEachThreshold() {
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 6_000), .continent)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 2_000), .continent)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 1_999), .country)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 400), .country)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 399.9), .region)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 60), .region)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 59.9), .city)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 6), .city)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 5.9), .district)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 0.8), .district)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 0.79), .street)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: 0), .street)
    }

    func test_level_unreadableRadius_isTheWidestGrain() {
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: .nan), .continent)
        XCTAssertEqual(UnifiedMapPlaceTitle.level(radiusKm: .infinity), .continent)
    }

    func test_resolve_eachGrain_namesItsOwnPart() {
        let expected: [(Double, UnifiedMapPlaceLevel, String)] = [
            (5_000, .continent, "Europe"), (900, .country, "France"), (120, .region, "Île-de-France"),
            (12, .city, "Paris"), (2, .district, "Le Marais"), (0.3, .street, "12 rue des Francs-Bourgeois"),
        ]
        for (radius, level, text) in expected {
            XCTAssertEqual(UnifiedMapPlaceTitle.resolve(radiusKm: radius, parts: paris()),
                           UnifiedMapPlaceTitle(level: level, text: text), "rayon \(radius)")
        }
    }

    // MARK: - Les replis

    func test_resolve_missingDistrict_fallsBackToTheCity() {
        let title = UnifiedMapPlaceTitle.resolve(radiusKm: 2, parts: paris(district: nil))

        XCTAssertEqual(title, UnifiedMapPlaceTitle(level: .city, text: "Paris"))
    }

    func test_resolve_missingStreet_fallsBackToTheLandmark_thenTheDistrict_thenTheCity() {
        XCTAssertEqual(UnifiedMapPlaceTitle.resolve(radiusKm: 0.3, parts: paris(street: nil))?.text, "Place des Vosges")
        XCTAssertEqual(UnifiedMapPlaceTitle.resolve(radiusKm: 0.3, parts: paris(landmark: nil, street: nil))?.text, "Le Marais")
        XCTAssertEqual(UnifiedMapPlaceTitle.resolve(radiusKm: 0.3, parts: paris(district: "  ", landmark: "", street: nil))?.text, "Paris")
    }

    func test_resolve_nothingWider_fallsBackToTheNearestFinerGrain() {
        let parts = UnifiedMapPlaceParts(country: nil, region: nil, city: "Paris", district: "Le Marais")

        XCTAssertEqual(UnifiedMapPlaceTitle.resolve(radiusKm: 900, parts: parts), UnifiedMapPlaceTitle(level: .city, text: "Paris"))
        XCTAssertEqual(UnifiedMapPlaceTitle.resolve(radiusKm: 5_000, parts: parts)?.text, "Paris")
    }

    func test_resolve_atSea_namesTheWater_andNothingKnownNamesNothing() {
        let sea = UnifiedMapPlaceParts(water: "Océan Atlantique")

        XCTAssertEqual(UnifiedMapPlaceTitle.resolve(radiusKm: 5_000, parts: sea)?.text, "Océan Atlantique")
        XCTAssertEqual(UnifiedMapPlaceTitle.resolve(radiusKm: 900, parts: sea)?.text, "Océan Atlantique")
        XCTAssertNil(UnifiedMapPlaceTitle.resolve(radiusKm: 12, parts: UnifiedMapPlaceParts()))
    }

    func test_fallbackOrder_widerFirst_nearestFirst() {
        XCTAssertEqual(UnifiedMapPlaceTitle.fallbackOrder(from: .district),
                       [.district, .city, .region, .country, .continent, .landmark, .street])
        XCTAssertEqual(UnifiedMapPlaceTitle.fallbackOrder(from: .street),
                       [.street, .landmark, .district, .city, .region, .country, .continent])
        XCTAssertEqual(UnifiedMapPlaceTitle.fallbackOrder(from: .continent),
                       [.continent, .country, .region, .city, .district, .landmark, .street])
    }

    // MARK: - La maille de la mémoire

    func test_cacheKey_sameMesh_sameKey_otherGrain_otherKey() {
        let here = UnifiedMapPoint(latitude: 48.8566, longitude: 2.3522)
        let near = UnifiedMapPoint(latitude: 48.8580, longitude: 2.3530)
        let far = UnifiedMapPoint(latitude: 48.9566, longitude: 2.3522)

        XCTAssertEqual(UnifiedMapPlaceTitle.cacheKey(center: here, level: .city), UnifiedMapPlaceTitle.cacheKey(center: near, level: .city))
        XCTAssertNotEqual(UnifiedMapPlaceTitle.cacheKey(center: here, level: .city), UnifiedMapPlaceTitle.cacheKey(center: far, level: .city))
        XCTAssertNotEqual(UnifiedMapPlaceTitle.cacheKey(center: here, level: .city), UnifiedMapPlaceTitle.cacheKey(center: here, level: .district))
        XCTAssertNotEqual(UnifiedMapPlaceTitle.cacheKey(center: here, level: .street), UnifiedMapPlaceTitle.cacheKey(center: near, level: .street))
        XCTAssertEqual(UnifiedMapPlaceTitle.cacheKey(center: here, level: .continent), UnifiedMapPlaceTitle.cacheKey(center: far, level: .continent))
    }

    // MARK: - Le continent et la rue (#24117)

    func test_continent_isReadFromTheCountry_andTheAmericasSplitNorthAndSouth() {
        XCTAssertEqual(UnifiedMapPlaceParts.continentCode(isoCountryCode: "FR"), "150")
        XCTAssertEqual(UnifiedMapPlaceParts.continentCode(isoCountryCode: "CM"), "002")
        XCTAssertEqual(UnifiedMapPlaceParts.continentCode(isoCountryCode: "JP"), "142")
        XCTAssertEqual(UnifiedMapPlaceParts.continentCode(isoCountryCode: "US"), "003")
        XCTAssertEqual(UnifiedMapPlaceParts.continentCode(isoCountryCode: "MX"), "003")
        XCTAssertEqual(UnifiedMapPlaceParts.continentCode(isoCountryCode: "BR"), "005")
        XCTAssertEqual(UnifiedMapPlaceParts.continentCode(isoCountryCode: "AU"), "009")
        XCTAssertNil(UnifiedMapPlaceParts.continentCode(isoCountryCode: nil))
    }

    func test_continent_isNamedInTheReadersLanguage() {
        XCTAssertEqual(UnifiedMapPlaceParts.continentName(isoCountryCode: "FR", locale: Locale(identifier: "fr_FR")), "Europe")
        XCTAssertEqual(UnifiedMapPlaceParts.continentName(isoCountryCode: "BR", locale: Locale(identifier: "fr_FR")),
                       "Amérique du Sud")
    }

    func test_street_putsTheNumberWhereTheCountryWritesIt() {
        XCTAssertEqual(UnifiedMapPlaceParts.street(name: "rue de Rivoli", number: "12", isoCountryCode: "FR"),
                       "12 rue de Rivoli")
        XCTAssertEqual(UnifiedMapPlaceParts.street(name: "Baker Street", number: "221B", isoCountryCode: "GB"),
                       "221B Baker Street")
        XCTAssertEqual(UnifiedMapPlaceParts.street(name: "Calle Mayor", number: "5", isoCountryCode: "ES"),
                       "Calle Mayor 5")
        XCTAssertEqual(UnifiedMapPlaceParts.street(name: "Hauptstraße", number: "3", isoCountryCode: nil),
                       "Hauptstraße 3")
    }

    func test_street_withoutNumber_isTheStreet_withoutStreet_isNothing() {
        XCTAssertEqual(UnifiedMapPlaceParts.street(name: "rue de Rivoli", number: " ", isoCountryCode: "FR"), "rue de Rivoli")
        XCTAssertNil(UnifiedMapPlaceParts.street(name: nil, number: "12", isoCountryCode: "FR"))
    }

    // MARK: - Le teneur du titre

    func test_moved_afterTheCalm_publishesTheTitleOfTheGrain() async {
        let (sut, geocoder) = makeSUT(parts: paris())

        sut.moved(frame(radiusKm: 12))
        XCTAssertNil(sut.title, "rien avant le calme")
        await sut.pending?.value

        XCTAssertEqual(sut.title, UnifiedMapPlaceTitle(level: .city, text: "Paris"))
        XCTAssertEqual(geocoder.partsCallCount, 1)
    }

    func test_moved_twiceInARow_onlyTheLastFrameIsAsked() async {
        let (sut, geocoder) = makeSUT(parts: paris())

        sut.moved(frame(10, radiusKm: 12))
        sut.moved(frame(20, radiusKm: 12))
        await sut.pending?.value

        XCTAssertEqual(geocoder.requestedLatitudes, [20])
    }

    func test_moved_backToAKnownMesh_answersAtOnce_withoutAsking() async {
        let (sut, geocoder) = makeSUT(parts: paris())
        sut.moved(frame(radiusKm: 12))
        await sut.pending?.value
        geocoder.partsResult = UnifiedMapPlaceParts(country: "Sénégal", city: "Dakar")
        sut.moved(frame(14.7, radiusKm: 12))
        await sut.pending?.value
        XCTAssertEqual(sut.title?.text, "Dakar")

        sut.moved(frame(radiusKm: 12))

        XCTAssertEqual(sut.title?.text, "Paris", "une maille connue répond dans le tour du geste")
        XCTAssertNil(sut.pending)
        XCTAssertEqual(geocoder.partsCallCount, 2)
    }

    func test_moved_whenNothingAnswers_keepsTheLastKnownTitle() async {
        let (sut, geocoder) = makeSUT(parts: paris())
        sut.moved(frame(radiusKm: 12))
        await sut.pending?.value
        geocoder.partsResult = nil

        sut.moved(frame(14.7, radiusKm: 12))
        await sut.pending?.value

        XCTAssertEqual(sut.title?.text, "Paris", "hors ligne ou en échec, le dernier titre reste")
        XCTAssertEqual(geocoder.partsCallCount, 2)
    }

    func test_moved_zoomingIn_changesTheGrainOfTheTitle() async {
        let (sut, _) = makeSUT(parts: paris())
        sut.moved(frame(radiusKm: 12))
        await sut.pending?.value

        sut.moved(frame(radiusKm: 2))
        await sut.pending?.value

        XCTAssertEqual(sut.title, UnifiedMapPlaceTitle(level: .district, text: "Le Marais"))
    }

    // MARK: - Le titre s'imprime sur la carte (gardes de source)

    func test_titleView_isPrintedOnTheMap_withoutAnyBlock() throws {
        let view = AppSourceGuard.stripComments(try source("Meeshy/Features/UnifiedMap/UnifiedMapPlaceTitleView.swift"))

        for surface in ["meeshyGlass", "Material", ".background(", "Capsule(", "MeeshyNote(", "MeeshyBadge("] {
            XCTAssertFalse(view.contains(surface), "le titre ne se pose dans aucun bloc : \(surface)")
        }
        XCTAssertTrue(view.contains(".allowsHitTesting(false)"))
        XCTAssertTrue(view.contains(".accessibilityAddTraits(.isHeader)"))
        XCTAssertFalse(view.contains("ProgressView"), "jamais d'attente affichée")
    }

    func test_screen_feedsTheTitle_whenTheFrameSettles() throws {
        let screen = try source("Meeshy/Features/UnifiedMap/UnifiedMapScreen.swift")

        XCTAssertTrue(screen.contains("placeTitler.moved(frame)"))
        XCTAssertTrue(screen.contains("UnifiedMapPlaceTitleHost(titler: placeTitler"))
    }

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }
}
