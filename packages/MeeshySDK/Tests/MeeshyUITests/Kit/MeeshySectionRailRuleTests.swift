import XCTest
@testable import MeeshyUI

/// Le rail de sections d'une vue complexe (planche `docs/product/vues-complexes-vue-finale.md`) :
/// les puces posées, la puce active, les sections dessinées, sans écran.
final class MeeshySectionRailRuleTests: XCTestCase {

    private typealias Rail = MeeshySectionRail<String>

    // MARK: - Les puces

    func test_troisSections_toutEnTete_puisLesSectionsDansLOrdre() {
        let rail = Rail(filled: ["a", "b", "c"], requested: .all)

        XCTAssertEqual(rail.items, [.all, .section("a"), .section("b"), .section("c")])
        XCTAssertTrue(rail.showsRail)
        XCTAssertEqual(rail.selection, .all)
        XCTAssertEqual(rail.visibleSections, ["a", "b", "c"])
        XCTAssertTrue(rail.showsAllOnlyContent)
    }

    func test_moinsDeTroisSections_pasDeRail_toutSeDessineCommeSousTout() {
        let rail = Rail(filled: ["a", "b"], requested: .section("a"))

        XCTAssertEqual(rail.items, [])
        XCTAssertFalse(rail.showsRail)
        XCTAssertEqual(rail.selection, .all)
        XCTAssertEqual(rail.visibleSections, ["a", "b"])
        XCTAssertTrue(rail.showsAllOnlyContent)
    }

    func test_leSeuilEstDeTroisSections() {
        XCTAssertEqual(Rail.minimumSections, 3)
        XCTAssertFalse(Rail(filled: [], requested: .all).showsRail)
        XCTAssertFalse(Rail(filled: ["a"], requested: .all).showsRail)
        XCTAssertTrue(Rail(filled: ["a", "b", "c", "d"], requested: .all).showsRail)
    }

    func test_uneSectionEnDouble_nAQuUnePuce() {
        let rail = Rail(filled: ["a", "b", "a", "c"], requested: .all)

        XCTAssertEqual(rail.items, [.all, .section("a"), .section("b"), .section("c")])
    }

    // MARK: - La puce active

    func test_unePuceChoisie_neDessineQueSaSection_niLesTuiles() {
        let rail = Rail(filled: ["a", "b", "c"], requested: .section("b"))

        XCTAssertEqual(rail.selection, .section("b"))
        XCTAssertEqual(rail.visibleSections, ["b"])
        XCTAssertTrue(rail.shows("b"))
        XCTAssertFalse(rail.shows("a"))
        XCTAssertFalse(rail.showsAllOnlyContent)
    }

    func test_laSectionDeLaPuceActiveSeVide_laSelectionRevientATout() {
        let rail = Rail(filled: ["a", "c", "d"], requested: .section("b"))

        XCTAssertEqual(rail.selection, .all)
        XCTAssertEqual(rail.visibleSections, ["a", "c", "d"])
    }

    // MARK: - La recherche

    func test_pendantUneRecherche_leRailSort_etToutesLesSectionsSeDessinent() {
        let rail = Rail(filled: ["a", "b", "c"], requested: .section("b"), isSearching: true)

        XCTAssertFalse(rail.showsRail)
        XCTAssertEqual(rail.visibleSections, ["a", "b", "c"])
    }

    func test_laPuceGardee_survitALaRecherche_etRevientQuandElleSEfface() {
        let during = Rail.kept(requested: .section("b"), filled: ["a", "c"], isSearching: true)
        XCTAssertEqual(during, .section("b"), "la recherche ne touche pas la puce gardée")

        let after = Rail.kept(requested: during, filled: ["a", "b", "c"], isSearching: false)
        XCTAssertEqual(after, .section("b"))
        XCTAssertEqual(Rail(filled: ["a", "b", "c"], requested: after).selection, .section("b"))
    }

    func test_horsRecherche_laPuceGardeeDontLaSectionSestVidee_redevientTout() {
        XCTAssertEqual(Rail.kept(requested: .section("b"), filled: ["a", "c", "d"], isSearching: false), .all)
        XCTAssertEqual(Rail.kept(requested: .section("a"), filled: ["a", "b"], isSearching: false), .all)
        XCTAssertEqual(Rail.kept(requested: .section("a"), filled: ["a", "b", "c"], isSearching: false), .section("a"))
    }

    func test_laPuceDitSaSection() {
        XCTAssertNil(MeeshySectionRailItem<String>.all.section)
        XCTAssertEqual(MeeshySectionRailItem<String>.section("a").section, "a")
    }

    // MARK: - L'identifiant d'une puce

    func test_unePuce_porteLIdentifiantQueLHoteLuiDonne() {
        XCTAssertNil(MeeshyChip(id: "a", title: "A").accessibilityIdentifier)
        let chip = MeeshyChip(id: "a", title: "A", accessibilityIdentifier: "friends.rail.all")
        XCTAssertEqual(chip.accessibilityIdentifier, "friends.rail.all")
        XCTAssertNotEqual(chip, MeeshyChip(id: "a", title: "A"), "l'identifiant fait partie de la valeur")
    }
}
