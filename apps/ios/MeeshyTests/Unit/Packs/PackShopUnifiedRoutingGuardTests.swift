import XCTest
import MeeshySDK
@testable import Meeshy

/// **Les stickers et les cadres du jeu se vendent dans la vitrine unique** (#10711).
///
/// Avant : deux Boutiques propres (`StickerPackShopScreen`, un `PackShopView` sur le magasin des
/// cadres) qui ne lisaient ni le prix ni la possession servis par `/packs/shop`. Un pack payant
/// y aurait été « installable » gratuitement. Le témoin garde le LIEN : les Réglages routent ces
/// deux domaines vers `UnifiedShopView`, comme les fonds, contours et bannières.
@MainActor
final class PackShopUnifiedRoutingGuardTests: XCTestCase {

    private static let path = "Meeshy/Features/Settings/Views/PacksSettingsView.swift"

    func test_lesReglagesRoutentStickersEtCadresVersLaVitrineUnique() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.path))
        XCTAssertTrue(source.contains("case .sticker, .wallpaper, .avatarRing, .banner, .bannerFrame:"),
                      "le domaine sticker doit passer par UnifiedShopView avec les autres (#10711)")
        XCTAssertFalse(source.contains("StickerPackShopScreen("),
                       "la seconde Boutique des stickers ne revient pas dans les Réglages (#10711)")
        XCTAssertTrue(source.contains("UnifiedShopView(initialDomain: .gloryFrame"),
                      "la page Boutique des cadres est la vitrine unique (#10711)")
        XCTAssertFalse(source.contains("store.toggle(slug: slug)"),
                       "les cadres ne s'installent plus par l'ancien magasin, sans prix ni possession (#10711)")
        XCTAssertTrue(source.contains("usageText: FrameUsageCopy.text"),
                      "la vitrine des cadres dit où chaque pack sert, comme le magasin qu'elle remplace (#10711)")
        XCTAssertTrue(source.contains("focusedSlug: focusedPack,\n                            language: PackShopScreen.language"),
                      "la vitrine des Réglages nomme ses packs dans la langue du lecteur (#10711)")
        XCTAssertTrue(source.contains("focusedSlug: focusedPack, language: language,"),
                      "la vitrine des cadres nomme ses packs dans la langue du lecteur (#10711)")
    }

    /// #11306 — la vitrine nomme le rang d'un pack à gagner avec le nom du jeu (`GameCopy`), pas une copie.
    func test_laVitrineDesReglagesNommeLesRangsAvecLeNomDuJeu() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.path))
        XCTAssertTrue(source.contains("language: PackShopScreen.language, rankName: GameCopy.rankName,"),
                      "« Rang Voix — Gloire manquante » : le nom du rang est celui que le jeu affiche (#11306)")
    }

    /// #24017 — la Boutique ouverte sans domaine s'ouvre par ses créateurs ; un domaine demandé (lien
    /// profond, fonds d'une conversation) garde sa vitrine filtrée.
    /// #26352 — l'écran ne décide plus seul : il remet sa PORTE à la règle `PackShopLanding`, qui ouvre les
    /// boutiques du seul créateur sans liste ni fiche, et rend la vitrine de l'écran quand la porte la garde.
    func test_laBoutiqueSansDomaineSOuvreParSesCreateurs() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.path))
        XCTAssertTrue(source.contains("self.door = PackShopDoor(domain: initialDomain, pack: focusedPack)"),
                      "l'écran dit par où l'on entre, la règle décide (#26352)")
        XCTAssertTrue(source.contains("private var browsesCreators: Bool { PackShopLanding.readsCreators(door) }"),
                      "seule une porte que la règle fait dépendre des créateurs passe par eux (#24017, #26352)")
        XCTAssertFalse(source.contains("initialDomain == nil && focusedPack == nil"),
                       "aucune seconde décision écrite dans l'écran (#26352)")
        XCTAssertTrue(source.contains("case .shop where browsesCreators:\n                PackCreatorsView("),
                      "la Boutique des Réglages passe par ses créateurs, d'où s'ouvrent leurs boutiques (#24017)")
        XCTAssertTrue(source.contains("onEarnMeeshes: earnMeeshesAction, door: door, inset: MeeshySpacing.lg) { shop }"),
                      "la porte des stickers garde la vitrine de l'écran quand aucun créateur seul n'y répond (#26352)")
        XCTAssertTrue(source.contains("case .shop: shop"), "un lien vers un domaine garde la vitrine filtrée")
    }

    /// #26352 — avec le seul créateur Meeshy, ce que rend chaque porte de l'écran.
    func test_avecUnSeulCreateur_lesPortesMenentASesBoutiques_saufCellesQuiGardentLeurVitrine() {
        let meeshy = PackPublisherRef(slug: "meeshy", name: "Meeshy", verified: true, official: true)
        let state = PackShopState().loaded(PackShopResponse(sections: [
            PackShopSection(domain: .sticker, packs: [ShopPack(slug: "mee", name: "Mee", publisher: meeshy)]),
            PackShopSection(domain: .banner, packs: [ShopPack(slug: "ciel", name: "Ciel", publisher: meeshy)]),
        ]))
        func landing(_ door: PackShopDoor) -> PackShopLanding {
            PackShopLanding.resolve(door: door, state: state, loadFailed: false)
        }

        for door in [PackShopDoor(), PackShopDoor(domain: .sticker)] {
            guard case .creatorShops(let creator, let opening) = landing(door) else {
                return XCTFail("un seul créateur : ses boutiques, sans liste de créateurs ni fiche")
            }
            XCTAssertEqual(creator.publisher.slug, "meeshy")
            XCTAssertEqual(creator.shops, [.stickers, .decorations])
            XCTAssertEqual(opening, .stickers, "les stickers d'abord")
        }
        XCTAssertEqual(landing(PackShopDoor(domain: .sticker, pack: "mee")), .vitrine, "un pack nommé reste mis en avant")
        XCTAssertEqual(landing(PackShopDoor(domain: .wallpaper)), .vitrine, "les fonds gardent leur vitrine")
        XCTAssertEqual(landing(PackShopDoor(domain: .banner)), .vitrine)
    }

    func test_lesOngletsDeCadresSuiventCeQueLaVitrineInstalle() {
        let state = PackShopState().loaded(PackShopResponse(sections: [
            PackShopSection(domain: .gloryFrame, packs: [
                ShopPack(slug: "or", name: "Or", installed: true),
                ShopPack(slug: "argent", name: "Argent", installed: false),
            ]),
            PackShopSection(domain: .sticker, packs: [ShopPack(slug: "mee", name: "Mee", installed: true)]),
        ]))

        XCTAssertEqual(FramePackShopScreen.installedSlugs(in: state), ["or"])
    }
}
