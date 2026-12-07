import XCTest
import MeeshySDK
@testable import Meeshy

/// La feuille d'une zone (#21324, vues P3 et P3 bis) : ce que la zone dit d'elle, qui de mes cercles est autour, et
/// les mots des puces et des boutons flottants.
@MainActor
final class UnifiedMapZoneSheetModelTests: XCTestCase {

    private let zone = UnifiedMapPoint(latitude: 48.87, longitude: 2.36)
    private let all = Set(PublicationKind.allCases)
    private let locale = Locale(identifier: "fr_FR")

    private func pin(_ id: String, _ latitude: Double, circle: RelationLevel?,
                     precision: SharedLocationPrecision = .exact) -> SharedLocationPin {
        SharedLocationPin(id: id, latitude: latitude, longitude: 2.36, radiusMeters: 25, precision: precision,
                          name: "Nom \(id)", initials: "N", presence: nil,
                          deadline: Date(timeIntervalSince1970: 1_800_003_600), circle: circle)
    }

    private func cell(post: Int = 0, reel: Int = 0, story: Int = 0) -> UnifiedMapDensityCell {
        UnifiedMapDensityCell(latitude: 48.87, longitude: 2.36, counts: [.post: post, .reel: reel, .story: story],
                              total: post + reel + story)
    }

    // MARK: - Les personnes d'un cercle

    func test_rows_closeTab_ordersNearestToZoneFirst() {
        let people = [pin("loin", 48.95, circle: .close), pin("pres", 48.871, circle: .close),
                      pin("ami", 48.87, circle: .friend)]

        let rows = UnifiedMapZoneSheetModel.rows(tab: .close, people: people, zone: zone, me: nil)

        XCTAssertEqual(rows.map(\.id), ["pres", "loin"])
    }

    func test_rows_unservedCircle_isInNoTab() {
        let people = [pin("inconnu", 48.87, circle: nil)]

        UnifiedMapZoneTab.allCases.forEach { tab in
            XCTAssertTrue(UnifiedMapZoneSheetModel.rows(tab: tab, people: people, zone: zone, me: nil).isEmpty)
        }
    }

    func test_rows_publicationsTab_listsNoPerson() {
        let people = [pin("ami", 48.87, circle: .friend)]

        XCTAssertTrue(UnifiedMapZoneSheetModel.rows(tab: .publications, people: people, zone: zone, me: nil).isEmpty)
    }

    func test_rows_fuzzyShare_saysApproximateDistance() throws {
        let people = [pin("flou", 48.90, circle: .blood, precision: .neighborhood)]

        let row = try XCTUnwrap(UnifiedMapZoneSheetModel.rows(tab: .blood, people: people, zone: zone, me: zone).first)

        guard case .approximate = row.fromZone else {
            return XCTFail("un partage flou ne rend jamais une distance au mètre : \(row.fromZone)")
        }
        guard case .approximate = row.fromMe else {
            return XCTFail("la distance à moi reste floue elle aussi : \(row.fromMe)")
        }
    }

    func test_rows_withoutMyPosition_keepsZoneDistanceAndHidesMine() throws {
        let people = [pin("pres", 48.871, circle: .friend)]

        let row = try XCTUnwrap(UnifiedMapZoneSheetModel.rows(tab: .friends, people: people, zone: zone, me: nil).first)

        XCTAssertEqual(row.fromMe, .unknown)
        guard case .exact = row.fromZone else { return XCTFail("la distance à la zone ne dépend pas de ma position") }
        XCTAssertEqual(UnifiedMapPublicationCopy.distances(row, locale: locale),
                       UnifiedMapPublicationCopy.fromZone(row.fromZone, locale: locale))
    }

    func test_distances_approximateShare_differsFromExactWording() {
        let exact = UnifiedMapPublicationCopy.fromZone(.exact(meters: 1_000, walkingMinutes: 12), locale: locale)
        let approximate = UnifiedMapPublicationCopy.fromZone(.approximate(meters: 1_000), locale: locale)

        XCTAssertNotEqual(exact, approximate, "« à environ » se lit, il ne se devine pas")
        XCTAssertNil(UnifiedMapPublicationCopy.fromZone(.unknown, locale: locale))
    }

    // MARK: - Ce que la zone dit d'elle

    func test_headline_dominantKind_namesIt() {
        XCTAssertEqual(UnifiedMapZoneSheetModel.headline(cell(post: 3, reel: 12, story: 4), enabled: all), .mostly(.reel))
    }

    func test_headline_tie_saysMixed() {
        XCTAssertEqual(UnifiedMapZoneSheetModel.headline(cell(post: 6, reel: 6), enabled: all), .mixed)
    }

    func test_headline_dominantKindSwitchedOff_namesTheNextOne() {
        XCTAssertEqual(UnifiedMapZoneSheetModel.headline(cell(post: 3, reel: 12, story: 4), enabled: [.post, .story]),
                       .mostly(.story))
    }

    func test_headlineCopy_neverSaysACount() {
        let digits = CharacterSet.decimalDigits
        let headlines: [UnifiedMapZoneHeadline] = PublicationKind.allCases.map(UnifiedMapZoneHeadline.mostly) + [.mixed]

        headlines.forEach { headline in
            let said = UnifiedMapPublicationCopy.headline(headline)
            XCTAssertFalse(said.isEmpty)
            XCTAssertNil(said.rangeOfCharacter(from: digits), "la zone se nomme par son type, jamais par un compte")
        }
        XCTAssertEqual(Set(headlines.map { UnifiedMapPublicationCopy.headline($0) }).count, headlines.count)
    }

    // MARK: - Les zones, pour qui ne voit pas la carte

    func test_zones_listsPaintedCellsDensestFirst_countlessCellLast() {
        let sparse = UnifiedMapDensityCell(latitude: 1, longitude: 0, counts: [.post: 3], total: 3)
        let dense = UnifiedMapDensityCell(latitude: 2, longitude: 0, counts: [.reel: 30], total: 30)
        let masked = UnifiedMapDensityCell(latitude: 3, longitude: 0, counts: nil, total: 1)
        let off = UnifiedMapDensityCell(latitude: 4, longitude: 0, counts: [.story: 50], total: 50)

        let zones = UnifiedMapZoneSheetModel.zones([sparse, masked, dense, off], cellSize: .city,
                                                   enabled: Set(PublicationKind.allCases))
        let filtered = UnifiedMapZoneSheetModel.zones([sparse, masked, dense, off], cellSize: .city, enabled: [.post, .reel])

        XCTAssertEqual(zones.map(\.cell.latitude), [4, 2, 1, 3], "une zone servie sans compte s'ouvre aussi (#21598)")
        XCTAssertEqual(filtered.map(\.cell.latitude), [2, 1])
        XCTAssertEqual(zones.first?.cellSize, .city)
    }

    func test_zone_frame_coversTheCellAndStaysOnItsMesh() {
        let zone = UnifiedMapZone(cell: cell(post: 3), cellSize: .city)

        XCTAssertEqual(zone.center, UnifiedMapPoint(latitude: 48.87, longitude: 2.36))
        XCTAssertEqual(zone.frame.center, zone.center)
        XCTAssertGreaterThanOrEqual(zone.frame.radiusKm, NearbyDensityCellSize.city.kilometers / 2)
    }

    func test_zone_frame_reachesTheCornersOfItsCell_whereTheMeshIsWidest() {
        let equator = UnifiedMapDensityCell(latitude: 0, longitude: 0, counts: [.post: 3], total: 3)

        NearbyDensityCellSize.allCases.forEach { cellSize in
            let zone = UnifiedMapZone(cell: equator, cellSize: cellSize)
            let half = cellSize.degrees / 2
            let toCorner = LocationMapRules.distanceMeters(fromLatitude: 0, fromLongitude: 0,
                                                           toLatitude: half, toLongitude: half)

            XCTAssertGreaterThanOrEqual(zone.frame.radiusKm * 1_000, toCorner,
                                        "une publication au coin de la cellule est dans la zone : le rayon demandé l'atteint")
        }
    }

    // MARK: - Les onglets

    func test_tab_circle_mapsEachPeopleTabToItsCircle() {
        XCTAssertNil(UnifiedMapZoneTab.publications.circle)
        XCTAssertEqual(UnifiedMapZoneTab.friends.circle, .friend)
        XCTAssertEqual(UnifiedMapZoneTab.close.circle, .close)
        XCTAssertEqual(UnifiedMapZoneTab.blood.circle, .blood)
        XCTAssertEqual(Set(UnifiedMapZoneTab.allCases.map { UnifiedMapPublicationCopy.tab($0) }).count, 4)
    }

    // MARK: - Aucun onglet vide, et la zone nommée par son lieu (#22641, #21420)

    func test_tabs_onlyPeopleTabsWithSomeone_publicationsAlwaysFirst() {
        let row = UnifiedMapZonePersonRow(id: "awa", name: "Awa", avatarURL: nil, circle: .close,
                                          fromZone: .unknown, fromMe: .unknown)

        let tabs = UnifiedMapZoneSheetModel.tabs(peopleByTab: [.friends: [], .close: [row], .blood: []])

        XCTAssertEqual(tabs, [.publications, .close])
    }

    func test_tabs_noOneAroundTheZone_onlyThePublications() {
        XCTAssertEqual(UnifiedMapZoneSheetModel.tabs(peopleByTab: [:]), [.publications])
    }

    func test_namingPrecision_followsTheMesh_aRegionIsNoPlace() {
        XCTAssertEqual(UnifiedMapZoneSheetModel.namingPrecision(.neighborhood), .neighborhood)
        XCTAssertEqual(UnifiedMapZoneSheetModel.namingPrecision(.city), .city)
        XCTAssertNil(UnifiedMapZoneSheetModel.namingPrecision(.region))
    }

    func test_zoneTitle_namedPlace_orTheGenericTitleUntilItIsKnown() {
        XCTAssertEqual(UnifiedMapPublicationCopy.zoneTitle(place: "Canal Saint-Martin"), "Canal Saint-Martin")
        XCTAssertEqual(UnifiedMapPublicationCopy.zoneTitle(place: nil), UnifiedMapPublicationCopy.zoneTitle)
        XCTAssertEqual(UnifiedMapPublicationCopy.zoneTitle(place: "  "), UnifiedMapPublicationCopy.zoneTitle)
    }

    // MARK: - Les mots des puces et des boutons

    func test_chipAccessibility_saysKindAndState() {
        PublicationKind.allCases.forEach { kind in
            XCTAssertFalse(UnifiedMapPublicationCopy.kind(kind).isEmpty)
        }
        XCTAssertEqual(Set(PublicationKind.allCases.map { UnifiedMapPublicationCopy.kind($0) }).count, 3)
        XCTAssertNotEqual(UnifiedMapPublicationCopy.chipValue(isOn: true), UnifiedMapPublicationCopy.chipValue(isOn: false),
                          "l'état d'une puce se dit, il ne tient pas à la seule couleur")
    }

    func test_modeButtonAccessibility_saysCurrentMode() {
        let said = UnifiedMapPublicationMode.allCases.map { UnifiedMapPublicationCopy.mode($0) }

        XCTAssertEqual(Set(said).count, UnifiedMapPublicationMode.allCases.count)
        XCTAssertFalse(UnifiedMapPublicationCopy.modeButton.isEmpty)
    }

    func test_styleButtonAccessibility_saysCurrentStyle() {
        let said = UnifiedMapStyle.allCases.map { UnifiedMapPublicationCopy.style($0) }

        XCTAssertEqual(Set(said).count, UnifiedMapStyle.allCases.count)
        XCTAssertFalse(UnifiedMapPublicationCopy.styleButton.isEmpty)
    }

    func test_locateButtonAccessibility_refused_saysSo() {
        XCTAssertNotEqual(UnifiedMapPublicationCopy.locate(isRefused: true), UnifiedMapPublicationCopy.locate(isRefused: false))
    }
}
