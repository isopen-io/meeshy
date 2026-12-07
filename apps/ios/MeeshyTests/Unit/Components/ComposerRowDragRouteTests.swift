import XCTest
import SwiftUI
@testable import Meeshy

/// #21961 — la zone de maintien couvre toute la rangée : seul un appui parti
/// du micro, hors prise, est un maintien. Depuis le retour porteur du
/// 2026-12-07 (point 9), aucun autre doigt ne déplace la barre.
final class ComposerRowDragRouteTests: XCTestCase {

    private static let layoutPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"
    private static let holdPath = "Meeshy/Features/Main/Components/ComposerRecordingHold.swift"
    private static let platePath = "Meeshy/Features/Main/Components/ComposerRecordingPlate.swift"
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

    /// Le bouton libellé du kit joue déjà son retour : la plaque n'en ajoute pas.
    func test_eachPlateButton_playsOneHaptic() throws {
        let plate = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.platePath))
        XCTAssertFalse(plate.contains("HapticFeedback.medium()"), "envoyer joue son retour dans la barre, une seule fois")
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.barPath))
        XCTAssertTrue(bar.contains("onKeep: keepRecordingFromPlate"), "Garder depuis la plaque ne rejoue pas le retour du kit")
    }

    /// La plaque garde sa hauteur quand le doigt la quitte, et ses issues
    /// passent en disques quand le texte agrandi ne tient plus.
    func test_thePlate_keepsItsHeight_andFitsLargeText() throws {
        let plate = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.platePath))
        XCTAssertFalse(plate.contains("if gesture == .holding { holdHint }"), "la ligne d'aide garde sa place au verrouillage")
        XCTAssertTrue(plate.contains("ViewThatFits(in: .horizontal)"), "les libellés longs ou agrandis ne débordent pas")
        XCTAssertTrue(plate.contains("MeeshyGlassButton("), "la forme compacte garde les teintes des issues, en disques")
    }
}
