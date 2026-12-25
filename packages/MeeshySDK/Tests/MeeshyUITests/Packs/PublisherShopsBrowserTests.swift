import XCTest
import MeeshySDK
@testable import MeeshyUI

/// **Avec un seul créateur, la Boutique s'ouvre dans ses boutiques** (#26352, porteur : « on n'a pas
/// besoin de boutique d'exemple, on a la boutique Meeshy et c'est suffisant, on l'affiche bien »).
///
/// La décision est à `PackShopLanding` (cœur du SDK, témoins dans `PackShopLandingTests`). Ici : ce
/// que la page choisit de montrer parmi les boutiques du créateur, et le fait que la page d'une
/// boutique et la Boutique à un seul créateur montent la MÊME liste de packs.
@MainActor
final class PublisherShopsBrowserTests: XCTestCase {

    private func source(_ file: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/\(file)")
        return try String(contentsOf: url, encoding: .utf8)
    }

    // MARK: - Les boutiques offertes

    func test_shops_beforeTheCreatorIsRead_areTheOnesTheShowcaseAlreadyKnows() {
        XCTAssertEqual(PublisherShopBrowsing.shops(read: nil, listed: [.stickers, .achievements]),
                       [.stickers, .achievements], "les puces ne surgissent pas après coup")
    }

    func test_shops_onceTheCreatorIsRead_areTheOnesItFills() {
        XCTAssertEqual(PublisherShopBrowsing.shops(read: [.stickers], listed: [.stickers, .achievements]), [.stickers])
        XCTAssertEqual(PublisherShopBrowsing.shops(read: [], listed: [.stickers]), [],
                       "une lecture qui ne rend aucune boutique n'en invente pas")
    }

    // MARK: - La boutique montrée

    func test_shown_withoutAChoice_isTheOneTheDoorOpens() {
        XCTAssertEqual(PublisherShopBrowsing.shown(chosen: nil, opening: .stickers,
                                                   among: [.stickers, .decorations, .achievements]), .stickers)
    }

    func test_shown_followsTheChipTheReaderTapped() {
        XCTAssertEqual(PublisherShopBrowsing.shown(chosen: .achievements, opening: .stickers,
                                                   among: [.stickers, .decorations, .achievements]), .achievements)
    }

    func test_shown_whenTheChosenShopIsGone_fallsBackOnTheDoor_thenOnTheFirstOffered() {
        XCTAssertEqual(PublisherShopBrowsing.shown(chosen: .decorations, opening: .stickers,
                                                   among: [.stickers, .achievements]), .stickers)
        XCTAssertEqual(PublisherShopBrowsing.shown(chosen: .decorations, opening: .stickers,
                                                   among: [.achievements]), .achievements)
    }

    func test_shown_whenTheCreatorFillsNoShop_isNothing() {
        XCTAssertNil(PublisherShopBrowsing.shown(chosen: .stickers, opening: .stickers, among: []))
    }

    // MARK: - Une seule liste de packs, une seule carte

    func test_theCreatorShopPage_andTheSingleCreatorBoard_mountTheSamePackList() throws {
        let page = try source("Packs/PublisherShopViews.swift")
        let board = try source("Packs/PublisherShopsBrowser.swift")
        XCTAssertTrue(page.contains("PublisherShopPackList(kind: kind, query: $query"),
                      "la page d'une boutique monte la liste partagée")
        XCTAssertTrue(board.contains("PublisherShopPackList(kind: shown, query: $query"),
                      "la Boutique à un seul créateur monte la même liste")
        XCTAssertEqual(board.components(separatedBy: "PublisherShopPackCard(item:").count - 1, 1,
                       "la carte d'un pack est construite en UN site")
        XCTAssertFalse(page.contains("PublisherShopPackCard(item:"), "la page ne reconstruit pas la carte")
    }

    func test_thePackList_keepsTheServedOrder_andOffersTheSearchOnlyOnALongShop() throws {
        let board = try source("Packs/PublisherShopsBrowser.swift")
        XCTAssertTrue(board.contains("PackShopSearch.shown(items, query: query, language: language)"),
                      "ce que la liste montre vient de la règle, qui garde l'ordre servi")
        XCTAssertTrue(board.contains("if PackShopSearch.isOffered(packCount: items.count) {"),
                      "le champ ne paraît qu'au-delà du seuil")
        XCTAssertFalse(board.contains(".sorted"), "la liste ne retrie jamais ce que le serveur sert")
    }

    func test_theCreatorsPage_asksTheRule_andHardCodesNoCreator() throws {
        let page = try source("Packs/PackCreatorsView.swift")
        XCTAssertTrue(page.contains("switch PackShopLanding.resolve(door: door, state: store.state, loadFailed: store.loadFailed) {"),
                      "la page ne décide rien : elle rend ce que la règle élit")
        XCTAssertTrue(page.contains("case .creatorShops(let creator, let opening):\n            framed {\n                PublisherShopsBrowser("),
                      "un seul créateur : ses boutiques dans la page, sans fiche")
        XCTAssertTrue(page.contains("case .vitrine:\n            vitrine\n"),
                      "une porte qui garde sa vitrine rend celle de l'hôte, telle quelle")
        XCTAssertFalse(page.lowercased().contains("\"meeshy\""), "aucun nom de créateur dans la page")
        XCTAssertFalse(page.contains("AnyView"), "la vitrine de l'hôte garde son type")
    }

    // MARK: - L'invite de recherche

    func test_searchPrompt_isTranslatedInTheSevenLanguages() throws {
        let data = try Data(contentsOf: URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Resources/Localizable.xcstrings"))
        let catalogue = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let strings = try XCTUnwrap(catalogue["strings"] as? [String: Any])
        let entry = try XCTUnwrap(strings["shop.search.prompt"] as? [String: Any])
        let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any])
        XCTAssertEqual(Set(localizations.keys), ["ar", "de", "en", "es", "fr", "it", "pt-BR"])
    }
}
