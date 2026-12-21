import XCTest
@testable import MeeshyUI

/// Directive porteur du 2026-12-18 (#24573) : « la barre header où on lit Chats
/// et Feeds avec les boutons à droite doit toujours rester visible ! C'est la
/// barre des stories qui doit se réduire. »
///
/// Elle RETOURNE celle du 2026-08-13, qui échangeait le titre contre la bande
/// de stories dans la barre (fente `titleAccessory`), et celle du 2026-08-18,
/// qui faisait défiler cette bande derrière les boutons. Ces gardes ont suivi :
/// elles épinglaient l'échange, elles épinglent désormais son absence.
///
/// La règle est une propriété STRUCTURELLE de l'en-tête — dans quel conteneur
/// une vue est posée, et ce qui module ou non le titre — que seul un test de
/// source peut dire.
final class CollapsibleHeaderPinnedBandGuardTests: XCTestCase {

    private func headerSource() throws -> String {
        ComposerSourceGuard.stripComments(
            try String(
                contentsOf: ComposerSourceGuard.packageRoot
                    .appendingPathComponent("Sources/MeeshyUI/Navigation/CollapsibleHeader.swift"),
                encoding: .utf8
            )
        )
    }

    private func occurrences(of needle: String, in haystack: String) -> Int {
        haystack.components(separatedBy: needle).count - 1
    }

    private func segment(of code: String, from start: String, to end: String) throws -> String {
        let lower = try XCTUnwrap(code.range(of: start), "Repère introuvable : \(start)")
        let upper = try XCTUnwrap(
            code.range(of: end, range: lower.upperBound ..< code.endIndex),
            "Repère introuvable après « \(start) » : \(end)"
        )
        return String(code[lower.upperBound ..< upper.lowerBound])
    }

    private let cedingModifiers = [".opacity(", ".accessibilityHidden(", ".allowsHitTesting("]

    /// La fente qui échangeait le titre contre la bande n'existe plus. Tant
    /// qu'elle existe, un hôte peut la remplir, et le titre recommence à céder.
    func test_theSlotThatTradedTheTitleForTheBandIsGone() throws {
        let code = try headerSource()
        XCTAssertFalse(
            code.contains("titleAccessory"),
            "L'en-tête n'a plus qu'UNE fente d'accessoire, sous la barre."
        )
        XCTAssertFalse(
            code.contains("inlineAccessoryReveal"),
            "…et plus aucune courbe qui efface le titre à mesure qu'une bande paraît."
        )
    }

    /// La bande a sa rangée, sous la barre : rendue une fois, après la rangée
    /// du titre et de ses actions, avant le filet, sur la surface de l'en-tête.
    func test_theAccessoryIsRenderedOnce_inItsOwnRowUnderTheBar() throws {
        let code = try headerSource()
        XCTAssertEqual(
            occurrences(of: "accessory()", in: code), 1,
            "La fente d'accessoire est rendue à UN endroit."
        )
        let bar = try XCTUnwrap(code.range(of: ".frame(height: headerHeight"))
        let row = try XCTUnwrap(code.range(of: "if let accessory {"))
        let divider = try XCTUnwrap(code.range(of: "Divider()"))
        let surface = try XCTUnwrap(code.range(of: ".background(headerBackground)"))
        XCTAssertTrue(
            bar.lowerBound < row.lowerBound,
            "La rangée d'accessoire vient APRÈS la barre : dans la barre, elle disputerait " +
            "sa place au titre et à ses actions."
        )
        XCTAssertTrue(
            row.lowerBound < divider.lowerBound,
            "…et avant le filet, qui ferme l'en-tête sous elle."
        )
        XCTAssertTrue(
            row.lowerBound < surface.lowerBound,
            "…sur la même surface de verre que la barre."
        )
    }

    /// Le titre ne cède RIEN : ni ses pixels, ni sa voix, ni son geste. Il se
    /// réduit avec le repli de la barre, et c'est tout.
    func test_theTitleNeverCedesItsPixelsItsVoiceOrItsTouch() throws {
        let code = try headerSource()
        let title = try segment(of: code, from: "Text(title)", to: ".accessibilityAddTraits(.isHeader)")
        let afterTitleSlot = try segment(
            of: code,
            from: ".padding(.leading, showBackButton ? 0 : 16)",
            to: "if showCollapsedSubtitle"
        )
        for modifier in cedingModifiers {
            XCTAssertFalse(
                title.contains(modifier),
                "Le titre ne porte pas \(modifier)…) : il reste visible, annoncé et touchable."
            )
            XCTAssertFalse(
                afterTitleSlot.contains(modifier),
                "La fente du titre ne porte pas \(modifier)…) non plus."
            )
        }
    }

    /// Les actions de droite ne se masquent jamais depuis l'en-tête : ni fondu,
    /// ni retrait de l'arbre d'accessibilité, ni geste coupé.
    func test_theTrailingActionsAreNeverHiddenByTheHeader() throws {
        let code = try headerSource()
        let actions = try segment(
            of: code,
            from: "trailing()",
            to: ".padding(.horizontal, CollapsibleHeaderMetrics.barHorizontalPadding)"
        )
        for modifier in cedingModifiers {
            XCTAssertFalse(
                actions.contains(modifier),
                "Les actions ne portent pas \(modifier)…) : elles restent là à tout défilement."
            )
        }
    }

    /// L'en-tête ne lit pas la courbe de la bande. C'est la bande qui porte sa
    /// hauteur révélée ; la barre, elle, ne grandit plus pour l'héberger.
    func test_theBarDoesNotGrowNorFadeForTheBand() throws {
        let code = try headerSource()
        let view = try segment(of: code, from: "public var body: some View {", to: "private var headerBackground")
        XCTAssertFalse(
            view.contains("pinnedBandReveal("),
            "La barre ne module rien sur la courbe de la bande."
        )
        XCTAssertTrue(
            code.contains("hasReveal ? Self.collapsedHeight * 1.3 : Self.collapsedHeight"),
            "Sans pastille centrale, la barre repliée fait sa hauteur standard."
        )
    }

    /// Le chrome épinglé est la barre repliée PLUS la bande : c'est la cote sous
    /// laquelle une ligne d'épinglage se pose. Elle dépasse l'en-tête déployé, et
    /// c'est le prix assumé d'un titre qui ne cède plus sa rangée.
    func test_thePinnedChromeIsTheCollapsedBarPlusTheBand() {
        XCTAssertEqual(
            CollapsibleHeaderMetrics.pinnedChromeHeight,
            CollapsibleHeaderMetrics.collapsedHeight + CollapsibleHeaderMetrics.pinnedBandHeight,
            accuracy: 0.0001
        )
        XCTAssertGreaterThan(
            CollapsibleHeaderMetrics.pinnedChromeHeight,
            CollapsibleHeaderMetrics.expandedHeight,
            "La bande s'AJOUTE à la barre : une cote égale ou inférieure à l'en-tête " +
            "déployé voudrait dire que la barre a recommencé à lui céder de la place."
        )
    }
}
