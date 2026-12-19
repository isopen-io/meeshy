import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #10925 — avant défilement, les points d'entrée de story en tête de la liste
/// des conversations ont EXACTEMENT les mesures de ceux du fil des posts. Depuis
/// #11033 les deux surfaces montent le MÊME `StoryTrayView`, qui lit
/// `StoryEntryMetrics`.
@MainActor
final class StoryEntryMetricsTests: XCTestCase {

    private func source(_ relativeToAppRoot: String) throws -> String {
        let code = AppSourceGuard.stripComments(try AppSourceGuard.unit(relativeToAppRoot))
        XCTAssertFalse(code.isEmpty, "\(relativeToAppRoot) : source vide — chemin faux")
        return code
    }

    private var feedTray: String {
        get throws { try source("Meeshy/Features/Stories/Views/StoryTrayView.swift") }
    }

    func test_theEntry_isTheFeedTrayAvatarAndRing() {
        XCTAssertEqual(StoryEntryMetrics.avatar, AvatarContext.storyTray.size)
        XCTAssertEqual(StoryEntryMetrics.ring, AvatarContext.storyTray.ringSize)
        XCTAssertEqual(StoryEntryMetrics.avatar, 88)
    }

    func test_theFeedTray_isAsTallAsTheSharedEntry() {
        XCTAssertEqual(StoryTrayView.trayHeight, StoryEntryMetrics.height)
    }

    /// La bande ÉPOUSE son contenu, au moins `trayHeight` (#24812) : à 120 pt fixes, un libellé agrandi par
    /// Dynamic Type poussait le contenu au-delà, et le défilement rognait le haut du cadre d'un auteur.
    func test_theTray_growsWithItsContentInsteadOfClippingAFrame() throws {
        let code = try feedTray
        XCTAssertTrue(code.contains(".fixedSize(horizontal: false, vertical: true)"), "la bande prend la hauteur de son contenu")
        XCTAssertTrue(code.contains(".frame(minHeight: Self.trayHeight)"), "et jamais moins que la réserve des bulles flottantes")
        XCTAssertFalse(code.contains(".frame(height: Self.trayHeight"), "une hauteur fixe rogne les cadres")
    }

    func test_theFeedTray_readsTheSharedMetrics() throws {
        let code = try feedTray
        for mesure in ["StoryEntryMetrics.labelWidth", "StoryEntryMetrics.labelFontSize",
                       "StoryEntryMetrics.labelSpacing", "StoryEntryMetrics.itemSpacing",
                       "StoryEntryMetrics.paddingVertical", "StoryEntryMetrics.avatarContext"] {
            XCTAssertTrue(code.contains(mesure), "StoryTrayView.swift doit lire \(mesure)")
        }
    }

    // MARK: Les pastilles du rail suivent la loi des badges d'avatar (#22622)

    func test_theRailBadges_areTheAvatarLawOnTheTileFootprint() {
        let law = AvatarAdornments.resolve(nominal: Double(StoryEntryMetrics.avatar))
        let badges = StoryEntryMetrics.badges

        XCTAssertEqual(badges, AvatarBadgeLayout(footprint: StoryEntryMetrics.avatar))
        XCTAssertEqual(badges.moodSide, CGFloat(law.mood.side), accuracy: 0.001)
        XCTAssertEqual(badges.moodGlyph, CGFloat(law.mood.glyph), accuracy: 0.001)
        XCTAssertEqual(badges.rim, CGFloat(law.rim), accuracy: 0.001)
        XCTAssertEqual(badges.moodSide, 29.568, accuracy: 0.001, "tuile de 88 : la même pastille que le web (29,6)")
    }

    func test_mySelfTile_givesItsMoodAndItsPlusTheSameLawDiameter() throws {
        let code = try feedTray
        let twinSide = ".frame(width: Self.badges.moodSide, height: Self.badges.moodSide)"
        let twinRim = ".avatarBadgeRim(theme.backgroundPrimary, width: Self.badges.rim)"

        XCTAssertTrue(code.contains("private static var badges: AvatarBadgeLayout { StoryEntryMetrics.badges }"),
                      "les pastilles de « Moi » lisent la loi des badges projetée sur la tuile")
        XCTAssertGreaterThanOrEqual(code.components(separatedBy: twinSide).count - 1, 2,
                                    "le (+) et la pastille d'humeur prennent le MÊME côté, celui de la loi")
        XCTAssertGreaterThanOrEqual(code.components(separatedBy: twinRim).count - 1, 2,
                                    "le (+) et la pastille d'humeur prennent le MÊME liseré, celui de la loi")
        XCTAssertTrue(code.contains(".font(MeeshyFont.emoji(Self.badges.moodGlyph))"),
                      "le glyphe de la pastille vide est celui de la loi")
        XCTAssertTrue(code.contains(".font(MeeshyFont.fixedGlyph(Self.badges.moodGlyph, weight: .bold))"),
                      "le (+) prend le glyphe de la loi, comme sa jumelle et comme Android — jamais une cote d'icône à lui")
        XCTAssertTrue(code.contains("MeeshyTapTarget.inset(forVisualSide: Self.badges.moodSide)"),
                      "la cible de 44 pt se calcule autour du côté de la loi")
    }

    // MARK: Mon cadre illustré dans la rangée (#15157)

    private func toile() throws -> AvatarRingDesign {
        try XCTUnwrap(AvatarRingCatalog.shared.packs.first { $0.slug == "cadres-illustres" }?.rings.first { $0.key == "toile-araignee" })
    }

    /// La rangée réserve ce que le cadre de « Moi » peint à sa taille normalisée (#19988) : rien n'est rogné —
    /// ni par le voisin (débordement latéral ≤ espacement + réserve), ni par le libellé, ni par le haut de la bande.
    func test_decorReserve_showsMyFrameWhole_withoutTouchingTheNeighbourOrTheLabel() throws {
        let reserve = StoryEntryMetrics.decorReserve(try toile())
        let spill = AvatarRingGeometry.spill(try toile(), avatarSize: StoryEntryMetrics.avatar)
        XCTAssertEqual(reserve.room, spill, accuracy: 0.001)
        XCTAssertEqual(spill, StoryEntryMetrics.avatar * (1 / 0.84 - 1) / 2, accuracy: 0.001, "le même encombrement que partout ailleurs")
        let halo = (StoryEntryMetrics.ring - StoryEntryMetrics.avatar) / 2
        XCTAssertGreaterThanOrEqual(halo + StoryEntryMetrics.labelSpacing + reserve.bottom, spill - 0.001, "libellé")
        XCTAssertGreaterThanOrEqual(halo + StoryEntryMetrics.paddingVertical + reserve.top, spill - 0.001, "haut de la bande")
        let lateral = (StoryEntryMetrics.labelWidth - StoryEntryMetrics.avatar) / 2 + StoryEntryMetrics.itemSpacing
            + (StoryEntryMetrics.labelWidth - StoryEntryMetrics.ring) / 2
        XCTAssertGreaterThanOrEqual(lateral + reserve.side, spill - 0.001, "anneau du voisin")
    }

    func test_decorReserve_withoutIllustratedFrame_isNothing() {
        XCTAssertEqual(StoryEntryMetrics.decorReserve(nil), .none)
    }
}
