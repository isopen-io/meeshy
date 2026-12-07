import XCTest
import SwiftUI
@testable import Meeshy

/// #21961 — la zone de maintien couvre toute la rangée, et un geste de
/// sous-arbre qui se reconnaît au premier contact éteint le glissé vers le bas
/// de la barre (fermer le clavier ou le panneau du (+)). La zone rend donc ce
/// glissé elle-même : seul un appui parti du micro, hors prise, est un
/// maintien ; tout autre doigt est le glissé vers le bas de la barre.
final class ComposerRowDragRouteTests: XCTestCase {

    private static let layoutPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"
    private static let holdPath = "Meeshy/Features/Main/Components/ComposerRecordingHold.swift"
    private static let platePath = "Meeshy/Features/Main/Components/ComposerRecordingPlate.swift"
    private static let barPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"

    // MARK: - Qui prend le doigt

    func test_aTouchStartingOnTheMic_outsideARecording_isAHold() {
        var route = ComposerRowDragRoute()
        XCTAssertEqual(route.change(startsOnMic: true, isRecording: false, translation: .zero), .hold)
        XCTAssertEqual(route.change(startsOnMic: true, isRecording: true, translation: CGSize(width: -40, height: 0)), .hold,
                       "la prise qui démarre sous le doigt ne lui retire pas le maintien")
    }

    func test_aDownwardDragStartingOffTheMic_isTheBarSwipe() {
        var route = ComposerRowDragRoute()
        XCTAssertEqual(route.change(startsOnMic: false, isRecording: false, translation: CGSize(width: 0, height: 4)), .none,
                       "sous la distance minimale, un toucher n'est pas un glissé : la barre ne bouge pas")
        XCTAssertEqual(route.change(startsOnMic: false, isRecording: false, translation: CGSize(width: 0, height: 30)),
                       .swipe(CGSize(width: 0, height: 30)))
        XCTAssertEqual(route.end(translation: CGSize(width: 0, height: 120)), .swipe(CGSize(width: 0, height: 120)))
    }

    func test_aDragOnTheMic_duringARecording_isTheBarSwipe() {
        var route = ComposerRowDragRoute()
        XCTAssertEqual(route.change(startsOnMic: true, isRecording: true, translation: CGSize(width: 0, height: 40)),
                       .swipe(CGSize(width: 0, height: 40)))
    }

    func test_aTap_offTheMic_endsWithoutAnySwipe() {
        var route = ComposerRowDragRoute()
        _ = route.change(startsOnMic: false, isRecording: false, translation: CGSize(width: 1, height: 1))
        XCTAssertEqual(route.end(translation: CGSize(width: 1, height: 1)), .none)
    }

    func test_theOwnerHoldsForTheWholeTouch_andResetsAfterIt() {
        var route = ComposerRowDragRoute()
        _ = route.change(startsOnMic: true, isRecording: false, translation: .zero)
        XCTAssertEqual(route.end(translation: CGSize(width: 0, height: 200)), .hold, "le maintien n'est jamais rendu en glissé")
        XCTAssertEqual(route, ComposerRowDragRoute())
        XCTAssertEqual(route.change(startsOnMic: false, isRecording: false, translation: CGSize(width: 0, height: 50)),
                       .swipe(CGSize(width: 0, height: 50)))
    }

    func test_aSystemInterruption_ofAnEngagedSwipe_asksTheBarToSettle() {
        var route = ComposerRowDragRoute()
        _ = route.change(startsOnMic: false, isRecording: false, translation: CGSize(width: 0, height: 40))
        XCTAssertTrue(route.interrupt(), "la barre déplacée par le doigt revient en place")
        XCTAssertFalse(route.interrupt())
        XCTAssertEqual(route, ComposerRowDragRoute())
    }

    // MARK: - Le glissé vers le bas, une loi pour les deux portes

    func test_swipeLaw_followsOnlyADownwardFinger_atHalfSpeed() {
        XCTAssertEqual(ComposerSwipeDownLaw.offset(for: CGSize(width: 0, height: 60)), 30)
        XCTAssertEqual(ComposerSwipeDownLaw.offset(for: CGSize(width: 0, height: -60)), 0)
    }

    func test_swipeLaw_dismissesPastEightyPoints() {
        XCTAssertFalse(ComposerSwipeDownLaw.dismisses(CGSize(width: 0, height: 80)))
        XCTAssertTrue(ComposerSwipeDownLaw.dismisses(CGSize(width: 0, height: 81)))
    }

    // MARK: - Retour porteur #22767 : le champ garde son doigt, le glissé est franc

    func test_change_toucherPartiDuChamp_neDeplaceJamaisLaBarre() {
        var route = ComposerRowDragRoute()
        XCTAssertEqual(route.change(startsOnMic: false, startsInField: true, isRecording: false,
                                    translation: CGSize(width: 0, height: 200)), .none)
        XCTAssertEqual(route.end(translation: CGSize(width: 0, height: 300)), .none,
                       "sélectionner ou déplacer le curseur ne réduit jamais la barre")
        XCTAssertFalse(route.interrupt())
    }

    func test_change_glissePlutotHorizontal_estAbandonnePourToutLeToucher() {
        var route = ComposerRowDragRoute()
        XCTAssertEqual(route.change(startsOnMic: false, isRecording: false, translation: CGSize(width: 12, height: 8)), .none)
        XCTAssertEqual(route.change(startsOnMic: false, isRecording: false, translation: CGSize(width: 12, height: 160)), .none,
                       "un geste parti de travers ne devient pas un glissé en chemin")
        XCTAssertEqual(route.end(translation: CGSize(width: 12, height: 160)), .none)
    }

    func test_change_gliseVersLeHaut_estAbandonne() {
        var route = ComposerRowDragRoute()
        XCTAssertEqual(route.change(startsOnMic: false, isRecording: false, translation: CGSize(width: 0, height: -20)), .none)
        XCTAssertEqual(route.end(translation: CGSize(width: 0, height: 120)), .none)
    }

    func test_dismisses_gliseDiagonal_neReduitPas() {
        XCTAssertFalse(ComposerSwipeDownLaw.dismisses(CGSize(width: 60, height: 100)), "|dy| doit dépasser 2·|dx|")
        XCTAssertTrue(ComposerSwipeDownLaw.dismisses(CGSize(width: 30, height: 100)))
    }

    /// La direction se juge sur le chemin, pas sur le premier échantillon : un
    /// vrai glissé vers le bas qui part avec un peu de dérive reste en attente,
    /// puis s'engage dès qu'il se dégage (#22767).
    func test_change_departAvecDeriveLaterale_attendPuisSEngage() {
        var route = ComposerRowDragRoute()
        XCTAssertEqual(route.change(startsOnMic: false, isRecording: false, translation: CGSize(width: 7, height: 8)), .none,
                       "ni engagé ni abandonné : la direction ne s'est pas encore dégagée")
        XCTAssertEqual(route.change(startsOnMic: false, isRecording: false, translation: CGSize(width: 9, height: 30)),
                       .swipe(CGSize(width: 9, height: 30)))
        XCTAssertEqual(route.end(translation: CGSize(width: 10, height: 120)), .swipe(CGSize(width: 10, height: 120)))
    }

    func test_change_gesteResteIndecis_auRelacher_rien() {
        var route = ComposerRowDragRoute()
        _ = route.change(startsOnMic: false, isRecording: false, translation: CGSize(width: 7, height: 8))
        XCTAssertEqual(route.end(translation: CGSize(width: 7, height: 9)), .none)
        XCTAssertFalse(route.interrupt())
    }

    func test_direction_seJugeSurLeChemin() {
        XCTAssertEqual(ComposerSwipeDownLaw.direction(CGSize(width: 3, height: 4)), .undecided, "en deçà du seuil : un toucher")
        XCTAssertEqual(ComposerSwipeDownLaw.direction(CGSize(width: 7, height: 8)), .undecided)
        XCTAssertEqual(ComposerSwipeDownLaw.direction(CGSize(width: 4, height: 20)), .down)
        XCTAssertEqual(ComposerSwipeDownLaw.direction(CGSize(width: 14, height: 8)), .other, "plutôt horizontal : une sélection, un défilement")
        XCTAssertEqual(ComposerSwipeDownLaw.direction(CGSize(width: 2, height: -14)), .other, "vers le haut")
    }

    func test_fieldOwnsTouch_dansLeChampOuSesPoignees_ouPendantUneSelection() {
        let field = CGRect(x: 60, y: 700, width: 240, height: 44)
        XCTAssertTrue(ComposerSwipeDownLaw.fieldOwnsTouch(start: CGPoint(x: 100, y: 720), field: field, selecting: false))
        XCTAssertTrue(ComposerSwipeDownLaw.fieldOwnsTouch(start: CGPoint(x: 100, y: 755), field: field, selecting: false),
                      "la poignée de sélection déborde sous le champ")
        XCTAssertTrue(ComposerSwipeDownLaw.fieldOwnsTouch(start: CGPoint(x: 10, y: 720), field: field, selecting: true))
        XCTAssertFalse(ComposerSwipeDownLaw.fieldOwnsTouch(start: CGPoint(x: 10, y: 720), field: field, selecting: false))
        XCTAssertFalse(ComposerSwipeDownLaw.fieldOwnsTouch(start: CGPoint(x: 10, y: 720), field: nil, selecting: false))
    }

    // MARK: - Montage

    /// Une sélection posée garde TOUT doigt, d'où qu'il parte : la rangée ET le
    /// verre (bande d'emojis, outils). Le champ publie sa place à la rangée.
    func test_laSelection_gardeLeDoigt_surLaRangeeEtSurLeVerre() throws {
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        XCTAssertEqual(layout.components(separatedBy: "fieldSelecting: selectedCharacterRange != nil").count - 1, 2,
                       "la zone de maintien ET le glissé du verre reçoivent la sélection")
        let field = try XCTUnwrap(layout.range(of: "textInputField"))
        let frame = try XCTUnwrap(layout.range(of: ".modifier(ComposerFieldHoldFrame())"))
        XCTAssertLessThan(field.lowerBound, frame.lowerBound)
        XCTAssertLessThan(layout.distance(from: field.upperBound, to: frame.lowerBound), 80,
                          "la place publiée est celle du champ")
    }

    func test_leVerre_neReduitPasLaBarre_pendantUneSelection() {
        var route = ComposerRowDragRoute()
        let startsInField = ComposerSwipeDownLaw.fieldOwnsTouch(start: CGPoint(x: 10, y: 600), field: nil, selecting: true)
        XCTAssertEqual(route.change(startsOnMic: false, startsInField: startsInField, isRecording: false,
                                    translation: CGSize(width: 0, height: 200)), .none)
        XCTAssertEqual(route.end(translation: CGSize(width: 0, height: 200)), .none)
    }

    func test_theHoldArea_handsTheSwipeBackToTheBar() throws {
        let hold = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.holdPath))
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        XCTAssertTrue(hold.contains("ComposerRowDragRoute"), "la zone décide qui prend le doigt par la loi")
        XCTAssertTrue(layout.contains("onSwipeChanged: swipeDownChanged"), "le glissé parti de la rangée rejoint celui de la barre")
        XCTAssertTrue(layout.contains("onSwipeEnded: swipeDownEnded"))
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
