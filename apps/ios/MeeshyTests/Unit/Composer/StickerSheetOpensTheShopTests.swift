import XCTest
@testable import Meeshy

/// **« Plus de stickers » ouvre LA boutique, au-dessus de la conversation** (#25274, porteur 2026-12-21 :
/// « quand je touche More stickers j'ai une feuille avec Mee, Meo, Mee & Meo et Shop alors que je suis
/// censé être dans le shop déjà »).
///
/// Il n'y a que des packs, et une seule vue pour les parcourir : la Boutique, qui s'ouvre par ses
/// vendeurs (Meeshy en premier). La feuille de stickers ne monte plus sa mini-boutique (Mee, Meo,
/// Mee & Meo, puis « Plus dans la boutique » qui partait vers les Réglages et quittait la conversation).
@MainActor
final class StickerSheetOpensTheShopTests: XCTestCase {

    private func sheetSource() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/MeeshyStickerSheet.swift"))
    }

    func test_plusDeStickers_monteLaBoutiqueParSesVendeurs_sansQuitterLaConversation() throws {
        let sheet = try sheetSource()
        XCTAssertTrue(sheet.contains("PacksSettingsView(leadsToMinting: false)"),
                      "la feuille ouvre LA boutique, par ses vendeurs, en feuille au-dessus d'elle")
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
