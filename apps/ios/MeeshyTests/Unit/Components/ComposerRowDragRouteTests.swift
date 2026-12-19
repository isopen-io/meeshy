import XCTest
import SwiftUI
@testable import Meeshy

/// #21961 — la zone de maintien couvre toute la rangée : seul un appui parti
/// du micro, hors prise, est un maintien. Depuis le retour porteur du
/// 2026-12-07 (point 9), aucun autre doigt ne déplace la barre.
final class ComposerRowDragRouteTests: XCTestCase {

    private static let layoutPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"
    private static let holdPath = "Meeshy/Features/Main/Components/ComposerRecordingHold.swift"
    private static let bandPath = "Meeshy/Features/Main/Components/ComposerVoiceBand.swift"
    private static let barPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"

    // MARK: - Qui prend le doigt

    func test_aTouchStartingOnTheMic_outsideARecording_isAHold() {
        var route = ComposerRowDragRoute()
        XCTAssertEqual(route.change(startsOnMic: true, isRecording: false), .hold)
        XCTAssertEqual(route.change(startsOnMic: true, isRecording: true), .hold,
                       "la prise qui démarre sous le doigt ne lui retire pas le maintien")
        XCTAssertEqual(route.end(), .hold)
    }

    /// Retour porteur du 2026-12-07 (point 9) : le glissé qui réduisait la
    /// barre n'existe plus. Un doigt parti hors du micro ne déplace rien,
    /// quelle que soit sa course : sélection et curseur restent libres.
    func test_change_glisseVerticalHorsDuMicro_neDeplaceJamaisLaBarre() {
        var route = ComposerRowDragRoute()
        XCTAssertEqual(route.change(startsOnMic: false, isRecording: false), .none)
        XCTAssertEqual(route.change(startsOnMic: false, isRecording: false), .none)
        XCTAssertEqual(route.end(), .none)
    }

    func test_change_micPendantUnePrise_neDeplaceJamaisLaBarre() {
        var route = ComposerRowDragRoute()
        XCTAssertEqual(route.change(startsOnMic: true, isRecording: true), .none)
        XCTAssertEqual(route.end(), .none)
    }

    func test_theOwnerHoldsForTheWholeTouch_andResetsAfterIt() {
        var route = ComposerRowDragRoute()
        _ = route.change(startsOnMic: true, isRecording: false)
        XCTAssertEqual(route.end(), .hold)
        XCTAssertEqual(route, ComposerRowDragRoute())
        XCTAssertEqual(route.change(startsOnMic: false, isRecording: false), .none)
    }

    // MARK: - Montage

    /// Aucun glissé sur la barre : ni zone sur le verre, ni décalage qui suit
    /// le doigt, ni relais depuis la rangée. Cacher passe par le ⌄ et le
    /// défilement franc du fil (`KeyboardFirstScrollGate`).
    func test_laBarre_neReagitPlusAUnGlisseVertical() throws {
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        let hold = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.holdPath))
        XCTAssertFalse(layout.contains("ComposerSwipeDownArea"), "plus de glissé posé sur le verre")
        XCTAssertFalse(layout.contains("dragOffsetY"), "la barre ne suit plus le doigt")
        XCTAssertFalse(layout.contains("swipeHandle"), "plus de poignée qui promet un glissé")
        XCTAssertFalse(hold.contains("onSwipe"), "la rangée ne relaie plus aucun glissé")
        XCTAssertTrue(hold.contains("ComposerRowDragRoute"), "la zone décide encore qui prend le doigt par la loi")
        XCTAssertTrue(layout.contains("recordedDuration: effectiveDuration"), "relâcher se juge sur la durée vraiment enregistrée")
    }

    /// #7849 — la barre de format s'empile AU-DESSUS de la rangée : dans le
    /// `ZStack` de la zone de maintien, la branche de repos est une colonne.
    func test_theFormatBar_stacksAboveTheRow_neverUnderIt() throws {
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        let row = try XCTUnwrap(layout.range(of: "ZStack(alignment: .bottom) {"))
        let tail = layout[row.upperBound...]
        let formatBar = try XCTUnwrap(tail.range(of: "ComposerFormatBar("))
        let column = try XCTUnwrap(tail.range(of: "VStack(spacing: 0) {"))
        XCTAssertLessThan(column.lowerBound, formatBar.lowerBound, "la barre de format et la rangée partagent une colonne")
    }

    /// #24360 — la rangée RESTE pendant la prise : la zone de maintien ne perd jamais la vue qui la porte,
    /// et (+) reste (+) : le ■ du spectre arrête déjà la prise (#24927).
    func test_theRowStaysDuringATake_andPlusStaysPlus() throws {
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        XCTAssertFalse(layout.contains("recordingPlate"), "aucune plaque ne remplace plus la rangée")
        XCTAssertFalse(layout.contains("ComposerRecordingCancelDoor"), "aucun × ne remplace (+) pendant la prise")
        XCTAssertTrue(layout.contains("isRecording: effectiveIsRecording"), "Envoyer reste pendant la prise, clavier présent ou non")
        XCTAssertTrue(layout.contains("if effectiveIsRecording { voiceBand }"), "l'onde vit dans la bande au-dessus du champ")
    }

    /// Le ■ refuse en silence une prise trop courte : un retour d'erreur, rien ne part (I11).
    func test_theStop_underTheMinimum_attachesNothing() throws {
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.bandPath))
        XCTAssertTrue(band.contains("guard ComposerVoiceBandLaw.outlasts(duration: duration) else { return HapticFeedback.error() }"))
    }
}
