import XCTest
@testable import Meeshy

/// Tour de recette du 2026-12-17 : avant le décroché, Micro, Caméra et Effets faisaient 64 pt et Raccrocher 56 pt,
/// leurs libellés ne tombaient pas sur la même ligne. Une seule mesure pour toute la rangée.
@MainActor
final class CallRingingButtonMetricsTests: XCTestCase {

    func test_theRingingRow_sharesOneDiameterAndOneColumn() throws {
        XCTAssertGreaterThanOrEqual(CallRingingButtonMetrics.diameter, 44)
        XCTAssertGreaterThan(CallRingingButtonMetrics.column, CallRingingButtonMetrics.diameter)

        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Controls.swift"))
        XCTAssertTrue(controls.contains(".endCallGlass(diameter: CallRingingButtonMetrics.diameter)"))
        XCTAssertTrue(controls.contains("kind: CallPreviewToggleRule.kind(lightsUp: hasActiveEffects)"))
        XCTAssertFalse(controls.contains(".callControlGlass("), "loi 1 : l'actif est le disque blanc plein, jamais un verre teinté")
        XCTAssertEqual(controls.components(separatedBy: ".frame(width: CallRingingButtonMetrics.column)").count - 1, 2, "Effets et Raccrocher")

        let preview = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallPreviewViews.swift"))
        XCTAssertTrue(preview.contains("CallPillGlyph("))
        XCTAssertTrue(preview.contains("diameter: CallRingingButtonMetrics.diameter"))
        XCTAssertFalse(preview.contains(".callControlGlass("), "loi 1 : l'actif est le disque blanc plein, jamais un verre teinté")
        XCTAssertTrue(preview.contains("lightsUp: !consent.sendsAudio"), "le micro s'allume quand il est COUPÉ")
        XCTAssertTrue(preview.contains("lightsUp: consent.sendsVideo"), "la caméra s'allume quand elle filme")
        XCTAssertTrue(preview.contains(".dynamicTypeSize(...DynamicTypeSize.xxxLarge)"), "264i : glyphe en Dynamic Type borné")
        XCTAssertTrue(preview.contains(".frame(width: CallRingingButtonMetrics.column)"))
    }

    func test_ringingAndConnectingRows_shareOneSpacingToken() throws {
        let states = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+States.swift"))
        XCTAssertEqual(states.components(separatedBy: "HStack(spacing: CallRingingButtonMetrics.rowSpacing)").count - 1, 2,
                       "sonnerie et connexion : une rangée, un espacement")
        XCTAssertFalse(states.contains("HStack(spacing: 40)"))
    }

    func test_outgoingStatus_saysTheLineOnce_hintGoesToVoiceOver() throws {
        let states = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+States.swift"))
        XCTAssertTrue(states.contains(".accessibilityHint(status.hint ?? \"\")"))
        XCTAssertFalse(states.contains("Text(hint)"), "l'indice ne redit pas la ligne à l'écran")
        XCTAssertFalse(states.contains("call.type.audio"), "« Appel… » dit l'appel : la pastille ne dit que le type")
    }

    func test_kind_lightsUp_isTheWhiteDisc() {
        XCTAssertEqual(CallPreviewToggleRule.kind(lightsUp: true), .active)
        XCTAssertEqual(CallPreviewToggleRule.kind(lightsUp: false), .normal)
    }
}
