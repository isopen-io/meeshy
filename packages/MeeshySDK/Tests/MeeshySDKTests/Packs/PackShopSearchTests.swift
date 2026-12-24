import XCTest
@testable import MeeshySDK

/// **Chercher un pack dans une boutique longue** (#26352) : par son nom et sa description dans la
/// langue du lecteur, sans tenir compte des accents ni de la casse, dans l'ordre servi.
final class PackShopSearchTests: XCTestCase {

    private func pack(_ slug: String, name: String, description: String = "",
                      names: [String: PackLocalizedName] = [:]) -> ShopPack {
        ShopPack(slug: slug, name: name, description: description, names: names)
    }

    private var fete: ShopPack { pack("fete", name: "Fête d’été", description: "Ballons et confettis") }
    private var amour: ShopPack {
        pack("amour", name: "Amour", description: "Cœurs et câlins",
             names: ["en": PackLocalizedName(name: "Love", description: "Hearts and hugs")])
    }
    private var chats: ShopPack { pack("chats", name: "Chats de Paris", description: "Des chats sur les toits") }

    private func fillers(_ count: Int) -> [ShopPack] {
        (1...count).map { pack("pack-\($0)", name: "Collection \($0)") }
    }

    /// Une boutique assez longue pour que la recherche s'offre : les trois packs nommés, puis du remplissage.
    private var longShop: [ShopPack] { [fete, amour, chats] + fillers(PackShopSearch.longListThreshold) }

    private func found(_ query: String, language: String = "fr", in packs: [ShopPack]? = nil) -> [String] {
        PackShopSearch.shown(packs ?? longShop, query: query, language: language) { $0 }.map(\.slug)
    }

    // MARK: Quand la recherche s'offre

    func test_search_isOfferedOnlyAboveTwelvePacks() {
        XCTAssertEqual(PackShopSearch.longListThreshold, 12)
        XCTAssertFalse(PackShopSearch.isOffered(packCount: 0))
        XCTAssertFalse(PackShopSearch.isOffered(packCount: 12))
        XCTAssertTrue(PackShopSearch.isOffered(packCount: 13))
    }

    func test_aShortShop_hasNoField_soAStaleQueryFiltersNothing() {
        let short = [fete, amour, chats]

        XCTAssertEqual(found("amour", in: short), ["fete", "amour", "chats"])
    }

    // MARK: La requête

    func test_emptyOrBlankQuery_showsEverything_inTheServedOrder() {
        let everything = longShop.map(\.slug)

        XCTAssertEqual(found(""), everything)
        XCTAssertEqual(found("   \n"), everything)
    }

    func test_query_ignoresAccents() {
        XCTAssertEqual(found("fete"), ["fete"])
        XCTAssertEqual(found("été"), ["fete"])
        XCTAssertEqual(found("ete"), ["fete"])
        XCTAssertEqual(found("câlins"), ["amour"])
    }

    func test_query_ignoresCase() {
        XCTAssertEqual(found("AMOUR"), ["amour"])
        XCTAssertEqual(found("FÊTE"), ["fete"])
        XCTAssertEqual(found("paris"), ["chats"])
    }

    func test_query_readsTheDescriptionToo() {
        XCTAssertEqual(found("confettis"), ["fete"])
        XCTAssertEqual(found("toits"), ["chats"])
    }

    func test_severalWords_mustAllBeFound_whereverTheyAre() {
        XCTAssertEqual(found("chats toits"), ["chats"])
        XCTAssertEqual(found("  paris   chats "), ["chats"])
        XCTAssertEqual(found("chats confettis"), [])
    }

    func test_noMatch_showsNothing() {
        XCTAssertEqual(found("hologramme"), [])
    }

    func test_matches_keepTheServedOrder() {
        XCTAssertEqual(found("collection 1"), ["pack-1", "pack-10", "pack-11", "pack-12"])
    }

    // MARK: La langue du lecteur

    func test_query_readsThePackInTheReadersLanguage() {
        XCTAssertEqual(found("love", language: "en"), ["amour"])
        XCTAssertEqual(found("hugs", language: "en-GB"), ["amour"])
        XCTAssertEqual(found("amour", language: "en"), [], "le lecteur anglophone lit « Love », pas « Amour »")
        XCTAssertEqual(found("love", language: "fr"), [])
        XCTAssertEqual(found("amour", language: "de"), ["amour"], "sans nom dans sa langue, le nom servi")
    }

    // MARK: Un pack seul

    func test_matches_saysWhetherOnePackAnswers() {
        XCTAssertTrue(PackShopSearch.matches(fete, query: "Fete", language: "fr"))
        XCTAssertTrue(PackShopSearch.matches(fete, query: "", language: "fr"))
        XCTAssertFalse(PackShopSearch.matches(fete, query: "amour", language: "fr"))
    }
}
