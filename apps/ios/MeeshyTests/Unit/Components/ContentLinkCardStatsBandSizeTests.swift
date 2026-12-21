import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **#22629 — la rangée d'actions de la carte de contenu est plus petite** : glyphes
/// de la taille d'un sous-titre, chiffres de la taille d'une légende, et chaque
/// commande garde une zone de toucher d'au moins 44 pt, plus grande que son dessin.
@MainActor
final class ContentLinkCardStatsBandSizeTests: XCTestCase {

    func test_glyph_isAboutFourteenPoints_aSubheadline() {
        XCTAssertEqual(ContentLinkCardFaceLayout.statGlyphSide, 14)
        XCTAssertEqual(MeeshyFont.textStyle(for: ContentLinkCardFaceLayout.statGlyphSide), .subheadline)
    }

    func test_ringOfMyState_followsTheGlyph_fivePointsLarger() {
        XCTAssertEqual(ContentLinkCardFaceLayout.statRingSide, ContentLinkCardFaceLayout.statGlyphSide + 5)
        XCTAssertEqual(MeeshyFont.textStyle(for: ContentLinkCardFaceLayout.statRingSide), .title3)
    }

    func test_figure_isACaption2() {
        XCTAssertEqual(ContentLinkCardFaceLayout.statFigureSize, MeeshyFont.captionSize)
        XCTAssertEqual(MeeshyFont.textStyle(for: ContentLinkCardFaceLayout.statFigureSize), .caption2)
    }

    func test_figure_gapBetweenGlyphAndNumber_isTheSmallestStep() {
        XCTAssertEqual(ContentLinkCardFaceLayout.statFigureSpacing, MeeshySpacing.xxs)
    }

    func test_touchArea_staysAtLeastFortyFourPoints_andLargerThanTheDrawing() {
        XCTAssertGreaterThanOrEqual(MeeshyControlSize.tapTarget, 44)
        XCTAssertGreaterThanOrEqual(ContentLinkCardFaceLayout.bandHeight, MeeshyControlSize.tapTarget)
        XCTAssertLessThan(ContentLinkCardFaceLayout.statRingSide, MeeshyControlSize.tapTarget)
    }

    func test_everyCommandOfTheRow_keepsItsHitFrame_andReadsItsSizesFromTheLayout() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardFaceOverlay.swift")
        let hitFrame = ".frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)"

        XCTAssertEqual(source.components(separatedBy: hitFrame).count - 1, 3, "vues, bascules (j'aime, favori), envoyer")
        XCTAssertGreaterThanOrEqual(source.components(separatedBy: ".contentShape(Rectangle())").count - 1, 3)
        XCTAssertTrue(source.contains("MeeshyFont.relative(ContentLinkCardFaceLayout.statFigureSize, weight: .semibold)"))
        XCTAssertTrue(source.contains("MeeshyFont.relative(ContentLinkCardFaceLayout.statRingSide, weight: .black)"))
        XCTAssertFalse(source.contains("MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold)"),
                       "le chiffre ne revient pas à la taille d'avant")
    }
}
