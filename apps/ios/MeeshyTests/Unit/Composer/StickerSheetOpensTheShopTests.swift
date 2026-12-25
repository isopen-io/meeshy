import XCTest
import MeeshySDK
@testable import Meeshy

/// **« Plus de stickers » ouvre LA boutique, au-dessus de la conversation** (#25274, porteur 2026-12-21 :
/// « quand je touche More stickers j'ai une feuille avec Mee, Meo, Mee & Meo et Shop alors que je suis
/// censé être dans le shop déjà »).
///
/// Il n'y a que des packs, et une seule vue pour les parcourir : la Boutique. La feuille de stickers ne
/// monte plus sa mini-boutique (Mee, Meo, Mee & Meo, puis « Plus dans la boutique » qui partait vers les
/// Réglages et quittait la conversation).
///
/// #26352 (porteur 2026-12-24 : « on n'a pas besoin de boutique d'exemple, on a la boutique Meeshy et c'est
/// suffisant ») — avec un seul créateur, la Boutique s'ouvre dans SA boutique de stickers : ni liste de
/// créateurs ni fiche entre le toucher et les packs. La liste revient quand un second créateur existe.
@MainActor
final class StickerSheetOpensTheShopTests: XCTestCase {

    private func sheetSource() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/MeeshyStickerSheet.swift"))
    }

    func test_plusDeStickers_monteLaBoutiqueParSesVendeurs_sansQuitterLaConversation() throws {
        let sheet = try sheetSource()
        XCTAssertTrue(sheet.contains("PacksSettingsView(leadsToMinting: false)"),
                      "la feuille ouvre LA boutique, par la porte sans domaine, en feuille au-dessus d'elle")
    }

    /// La porte de la feuille ne nomme ni domaine ni pack : c'est `PackShopDoor()`. Avec un seul créateur,
    /// elle tombe dans sa boutique de stickers ; avec deux, sur la liste des créateurs.
    func test_plusDeStickers_avecUnSeulCreateur_arriveDansSaBoutiqueDeStickers() {
        let meeshy = PackPublisherRef(slug: "meeshy", name: "Meeshy", verified: true, official: true)
        let studio = PackPublisherRef(slug: "lumiere", name: "Studio Lumière", verified: true, official: false)
        func shop(_ stickers: [ShopPack]) -> PackShopState {
            PackShopState().loaded(PackShopResponse(sections: [
                PackShopSection(domain: .gloryFrame, packs: [ShopPack(slug: "or", name: "Or", publisher: meeshy)]),
                PackShopSection(domain: .sticker, packs: stickers),
            ]))
        }
        let alone = shop([ShopPack(slug: "mee", name: "Mee", publisher: meeshy)])
        let shared = shop([ShopPack(slug: "mee", name: "Mee", publisher: meeshy),
                           ShopPack(slug: "neon", name: "Néon", publisher: studio)])

        guard case .creatorShops(let creator, let opening) =
                PackShopLanding.resolve(door: PackShopDoor(), state: alone, loadFailed: false) else {
            return XCTFail("un seul créateur : la boutique de stickers, directement")
        }
        XCTAssertEqual(creator.publisher.slug, "meeshy")
        XCTAssertEqual(opening, .stickers, "les stickers d'abord, même servis après les cadres")
        guard case .creators(let creators) =
                PackShopLanding.resolve(door: PackShopDoor(), state: shared, loadFailed: false) else {
            return XCTFail("deux créateurs : la liste des créateurs revient d'elle-même")
        }
        XCTAssertEqual(creators.map(\.publisher.slug), ["meeshy", "lumiere"])
    }

    func test_laMiniBoutiqueDeLaFeuilleNExistePlus() throws {
        let sheet = try sheetSource()
        XCTAssertFalse(sheet.contains("StickerPackShopScreen"), "plus de mini-boutique Mee/Meo/Mee & Meo")
        XCTAssertFalse(sheet.contains("StickerPackShopView("), "plus de mini-boutique Mee/Meo/Mee & Meo")
        XCTAssertFalse(sheet.contains("sticker.sheet.shopMore"), "plus de lien qui part vers les Réglages")
    }

    func test_laBoutiqueRefermee_laFeuilleRelitSesPacksInstalles() throws {
        let sheet = try sheetSource()
        XCTAssertTrue(sheet.contains("PacksSettingsView(leadsToMinting: false)\n                .onDisappear { Task { await reloadInstalledPacks() } }"),
                      "un pack installé dans la boutique paraît dans la feuille dès qu'on y revient")
    }
}
