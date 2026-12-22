import XCTest
import MeeshySDK
@testable import MeeshyUI

/// La Boutique et son plein écran sont faits du kit : une puce, un bouton qui
/// porte son attente, un verre, des jetons K26 (#25634).
@MainActor
final class PacksKitPassTests: XCTestCase {

    private func source(_ file: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Packs/\(file)")
        return try String(contentsOf: url, encoding: .utf8)
    }

    // MARK: - Les onglets d'une Boutique

    func test_tabChip_shopEntry_isTheBagGlyphAlone_namedByItsTitle() {
        let chip = PackShopTabBar.chip(for: PackShopTabBar.Entry(page: .shop, title: "Catalogue"))
        XCTAssertEqual(chip.systemImage, "bag.fill")
        XCTAssertTrue(chip.title.isEmpty, "le mot est déjà le titre de l'écran : la puce ne le redit pas")
        XCTAssertEqual(chip.accessibilityLabel, "Catalogue")
        XCTAssertTrue(chip.hasAccessibleName)
    }

    func test_tabChip_packEntry_carriesThePackName() {
        let chip = PackShopTabBar.chip(for: PackShopTabBar.Entry(page: .pack("aurora"), title: "Aurora"))
        XCTAssertEqual(chip.id, .pack("aurora"))
        XCTAssertEqual(chip.title, "Aurora")
        XCTAssertNil(chip.systemImage)
    }

    func test_domainChips_areOnePerOfferedDomain_titledLikeTheSettings() {
        let chips = UnifiedShopView.domainChips([.sticker, .wallpaper])
        XCTAssertEqual(chips.map(\.id), [.sticker, .wallpaper])
        XCTAssertEqual(chips.map(\.title), [UnifiedShopView.title(of: .sticker), UnifiedShopView.title(of: .wallpaper)])
    }

    func test_packs_neverRedrawTheBrandGradientChip() throws {
        for file in ["FramePackShelfView.swift", "UnifiedShopView.swift", "PackElementViewer.swift"] {
            XCTAssertFalse(try source(file).contains("Capsule().fill(MeeshyColors.brandGradient)"), file)
        }
    }

    // MARK: - L'erreur porte son geste, du kit

    func test_loadErrors_areTheKitStateBlock_neverABorderedButton() throws {
        for file in ["UnifiedShopView.swift", "PublisherShopViews.swift"] {
            XCTAssertFalse(try source(file).contains(".buttonStyle(.bordered)"), file)
        }
        for file in ["MyPacksView.swift", "UnifiedShopView.swift", "PublisherShopViews.swift"] {
            let code = try source(file)
            XCTAssertTrue(code.contains("MeeshyStateBlock(kind: .error"), file)
            XCTAssertTrue(code.contains("\"common.retry\""), file)
        }
    }

    // MARK: - Le plein écran

    func test_viewer_badgeAndFooter_areKitGlass_andTheBadgeIsAbsentForOneElement() throws {
        let code = try source("PackElementViewer.swift")
        XCTAssertFalse(code.contains(".regularMaterial"))
        XCTAssertTrue(code.contains(".meeshyGlass(in: Capsule()"))
        XCTAssertTrue(code.contains(".meeshyGlass(in: Rectangle()"))
        XCTAssertFalse(code.contains(".opacity(elements.count > 1 ? 1 : 0)"), "une pastille cachée reste montée")
        XCTAssertTrue(code.contains("if elements.count > 1 {"))
    }

    /// Le verre du pied descend sous l'indicateur d'accueil ; son CONTENU
    /// (Équiper, le nom) reste dans la zone sûre.
    func test_viewer_footerGlassReachesTheEdge_butItsContentKeepsTheSafeArea() throws {
        let code = try source("PackElementViewer.swift")
        XCTAssertTrue(code.contains(".background { Color.clear.meeshyGlass(in: Rectangle(), tone: .theme).ignoresSafeArea(edges: .bottom) }"))
        XCTAssertFalse(code.contains(".meeshyGlass(in: Rectangle(), tone: .theme)\n        .ignoresSafeArea(edges: .bottom)"))
    }

    func test_viewer_movesUnderK26_readingReduceMotion() throws {
        let code = try source("PackElementViewer.swift")
        XCTAssertFalse(code.contains(".spring("))
        XCTAssertFalse(code.contains("withAnimation"))
        XCTAssertTrue(code.contains("meeshyWithMotion(.morph, reduceMotion: reduceMotion)"))
        XCTAssertTrue(code.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
    }

    func test_viewer_footer_writesThePackNameOnce_withoutAnElement() throws {
        let code = try source("PackElementViewer.swift")
        XCTAssertTrue(code.contains("if element != nil, let row {"), "sans élément, la ligne du pack redisait le titre")
    }

    func test_installAndEquip_areKitButtons_whoseWaitIsOnTheButton() throws {
        let code = try source("PackElementViewer.swift")
        XCTAssertFalse(code.contains(".opacity(busy ? 0.6 : 1)"))
        XCTAssertTrue(code.contains("isPending: busy"))
        XCTAssertTrue(code.contains("shop.pack.button.\\(row.slug)"))
        XCTAssertTrue(code.contains(".meeshyMotion(.morph, value: equipped)"))
        XCTAssertFalse(code.contains(".disabled(equipped)"), "Équipé reste lisible, pas grisé")
        XCTAssertTrue(code.contains("shop.viewer.equip"))
    }
}
