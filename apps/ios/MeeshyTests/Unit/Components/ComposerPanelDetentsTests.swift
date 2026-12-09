import XCTest
@testable import Meeshy

/// **Le panneau d'ajout se tire au doigt entre trois hauteurs** (#22694,
/// écran P) : compacte = la hauteur du clavier, moyenne, grande ; le doigt
/// porte le panneau, le relâcher choisit une détente, et le bas de la course
/// le referme.
final class ComposerPanelDetentsTests: XCTestCase {

    /// iPhone 17 Pro en portrait : fenêtre 874, marges 62 / 34, clavier 336.
    private func phone(compact: CGFloat = 336) -> ComposerPanelDetents {
        ComposerPanelDetents(compact: compact, windowHeight: 874, safeAreaTop: 62, safeAreaBottom: 34)
    }

    // MARK: - Les trois hauteurs

    func test_heights_compactIsTheKeyboard_largeLeavesTheComposerVisible_mediumSitsBetween() {
        let detents = phone()
        XCTAssertEqual(detents.height(.compact), 336)
        XCTAssertEqual(detents.height(.large), 874 - 62 - 34 - ComposerPanelHeightLaw.composerChromeReserve)
        XCTAssertEqual(detents.height(.medium), ((336 + detents.height(.large)) / 2).rounded())
        XCTAssertEqual(detents.offered, [.compact, .medium, .large])
    }

    /// Paysage : la place manque, la grande hauteur ne dépasse pas la compacte
    /// d'assez pour qu'une détente se lise — une seule reste offerte.
    func test_offered_onAShortWindow_collapsesToCompactOnly() {
        let landscape = ComposerPanelDetents(compact: 200, windowHeight: 402, safeAreaTop: 0, safeAreaBottom: 21)
        XCTAssertEqual(landscape.offered, [.compact])
        XCTAssertEqual(landscape.height(.large), 200, "une détente absente rend la compacte")
        XCTAssertEqual(landscape.height(.medium), 200)
    }

    func test_large_neverFallsBelowCompact() {
        let tiny = ComposerPanelDetents(compact: 300, windowHeight: 400, safeAreaTop: 20, safeAreaBottom: 20)
        XCTAssertEqual(tiny.height(.large), 300)
    }

    // MARK: - Le relâcher choisit une détente

    func test_settle_dragUpPastTheMiddle_landsOnTheNearestDetent() {
        let detents = phone()
        let toMedium = detents.height(.medium) - detents.height(.compact)
        XCTAssertEqual(detents.settle(from: .compact, translation: -toMedium, predicted: -toMedium), .detent(.medium))
        let toLarge = detents.height(.large) - detents.height(.compact)
        XCTAssertEqual(detents.settle(from: .compact, translation: -toLarge, predicted: -toLarge), .detent(.large))
    }

    func test_settle_shortDrag_returnsToItsDetent() {
        XCTAssertEqual(phone().settle(from: .medium, translation: -20, predicted: -30), .detent(.medium))
        XCTAssertEqual(phone().settle(from: .medium, translation: 20, predicted: 30), .detent(.medium))
    }

    /// Le flick court aboutit : la vélocité projetée fait franchir une
    /// détente dans le sens du doigt, jamais à contresens.
    func test_settle_flickUp_stepsOneDetentUp() {
        XCTAssertEqual(phone().settle(from: .compact, translation: -12, predicted: -100), .detent(.medium))
        XCTAssertEqual(phone().settle(from: .medium, translation: -12, predicted: -100), .detent(.large))
        XCTAssertEqual(phone().settle(from: .large, translation: -12, predicted: -100), .detent(.large))
    }

    func test_settle_flickDown_stepsOneDetentDown_andClosesFromCompact() {
        XCTAssertEqual(phone().settle(from: .large, translation: 12, predicted: 100), .detent(.medium))
        XCTAssertEqual(phone().settle(from: .medium, translation: 12, predicted: 100), .detent(.compact))
        XCTAssertEqual(phone().settle(from: .compact, translation: 12, predicted: 100), .close)
    }

    func test_settle_dragDownBelowCompact_closes() {
        XCTAssertEqual(phone().settle(from: .compact, translation: 44, predicted: 44), .close)
        XCTAssertEqual(phone().settle(from: .compact, translation: 30, predicted: 40), .detent(.compact))
    }

    func test_settle_velocityAgainstTheFinger_isIgnored() {
        XCTAssertEqual(phone().settle(from: .medium, translation: 10, predicted: -200), .detent(.medium))
        XCTAssertEqual(phone().settle(from: .medium, translation: -10, predicted: 200), .detent(.medium))
    }

    /// Une grande course vers le bas depuis la grande hauteur se pose où le
    /// doigt l'emmène — jamais une fermeture par-dessus deux détentes.
    func test_settle_longDragDownFromLarge_landsOnCompact_notClosed() {
        let detents = phone()
        let toCompact = detents.height(.large) - detents.height(.compact)
        XCTAssertEqual(detents.settle(from: .large, translation: toCompact, predicted: toCompact), .detent(.compact))
    }

    /// Le relâcher RÉEL d'un lancé : la projection dépasse de loin la course
    /// du doigt. Depuis la grande hauteur, il franchit UNE détente — la
    /// fermeture n'est permise qu'à partir de la compacte.
    func test_settle_flickDownFromLarge_withReleaseVelocity_landsOnMedium_neverCloses() {
        XCTAssertEqual(phone().settle(from: .large, translation: 150, predicted: 700), .detent(.medium))
    }

    func test_settle_flickUpFromCompact_withReleaseVelocity_landsOnMedium_notLarge() {
        XCTAssertEqual(phone().settle(from: .compact, translation: -30, predicted: -700), .detent(.medium))
    }

    func test_settle_hardFlickDownFromMedium_landsOnCompact_notClosed() {
        XCTAssertEqual(phone().settle(from: .medium, translation: 400, predicted: 900), .detent(.compact))
    }

    func test_settle_flickDownFromCompact_withReleaseVelocity_closes() {
        XCTAssertEqual(phone().settle(from: .compact, translation: 30, predicted: 600), .close)
    }

    func test_settle_onACollapsedWindow_staysCompactOrCloses() {
        let landscape = ComposerPanelDetents(compact: 200, windowHeight: 402, safeAreaTop: 0, safeAreaBottom: 21)
        XCTAssertEqual(landscape.settle(from: .compact, translation: -80, predicted: -200), .detent(.compact))
        XCTAssertEqual(landscape.settle(from: .compact, translation: 60, predicted: 60), .close)
    }

    // MARK: - La grande hauteur laisse la barre MESURÉE visible

    /// Trois pièces jointes, une réponse citée ou un Dynamic Type AX5
    /// grandissent la barre : la grande hauteur recule d'autant, le haut du
    /// verre ne passe pas sous l'en-tête de la conversation.
    func test_large_withATallerComposer_recedesByTheMeasuredChrome() {
        let plain = phone()
        let tall = ComposerPanelDetents(compact: 336, windowHeight: 874, safeAreaTop: 62, safeAreaBottom: 34,
                                        chromeReserve: ComposerPanelHeightLaw.chromeReserve(measuredChrome: 200))
        XCTAssertEqual(tall.height(.large), 874 - 62 - 34 - 200 - ComposerPanelHeightLaw.hostHeaderAllowance)
        XCTAssertLessThan(tall.height(.large), plain.height(.large))
    }

    func test_chromeReserve_neverFallsBelowTheFixedReserve() {
        XCTAssertEqual(ComposerPanelHeightLaw.chromeReserve(measuredChrome: 0), ComposerPanelHeightLaw.composerChromeReserve)
        XCTAssertEqual(ComposerPanelHeightLaw.chromeReserve(measuredChrome: 300), 300 + ComposerPanelHeightLaw.hostHeaderAllowance)
    }

    // MARK: - Panneau → clavier sans saut

    func test_keyboardHandoff_fromCompact_givesTheKeyboardAtOnce() {
        XCTAssertEqual(ComposerPanelKeyboardHandoff.foldDelay(from: .compact, riseMilliseconds: 360), 0)
    }

    func test_keyboardHandoff_fromMediumOrLarge_foldsToCompactFirst_forTheSpringDuration() {
        XCTAssertEqual(ComposerPanelKeyboardHandoff.foldDelay(from: .medium, riseMilliseconds: 360), 0.36, accuracy: 0.0001)
        XCTAssertEqual(ComposerPanelKeyboardHandoff.foldDelay(from: .large, riseMilliseconds: 360), 0.36, accuracy: 0.0001)
        XCTAssertEqual(ComposerPanelKeyboardHandoff.foldDelay(from: .large, riseMilliseconds: 0), 0, "Réduire les animations : aucun délai")
    }

    // MARK: - Clavier → panneau sans saut (recette 1, critère panneau-geste)

    func test_arrival_keyboardShown_ridesTheKeyboard_withoutAnimatingItsOwnLayout() {
        let arrival = ComposerPanelArrival.resolve(keyboardShown: true)
        XCTAssertEqual(arrival, .ridesKeyboard)
        XCTAssertFalse(arrival.animatesLayout, "Le clavier s'en va sur SA courbe ; un ressort de plus creusait la barre de ~200 pt")
    }

    func test_arrival_noKeyboard_risesWithTheKitSpring() {
        let arrival = ComposerPanelArrival.resolve(keyboardShown: false)
        XCTAssertEqual(arrival, .rises)
        XCTAssertTrue(arrival.animatesLayout)
    }

    func test_motionKey_ridingTheKeyboard_neverTriggersTheImplicitSpring() {
        XCTAssertEqual(ComposerPanelArrival.motionKey(open: true, arrival: .ridesKeyboard),
                       ComposerPanelArrival.motionKey(open: false, arrival: .ridesKeyboard))
        XCTAssertNotEqual(ComposerPanelArrival.motionKey(open: true, arrival: .rises),
                          ComposerPanelArrival.motionKey(open: false, arrival: .rises))
    }

    func test_keyboardReturn_panelLeavesOnlyWhenTheKeyboardArrives_once() {
        var handoff = ComposerPanelKeyboardReturn()
        XCTAssertFalse(handoff.keyboardArrived(), "Un clavier qui monte sans demande ne ferme pas le panneau")
        handoff.request()
        XCTAssertTrue(handoff.keyboardArrived(), "Le panneau part dans la passe où le clavier arrive, jamais avant")
        XCTAssertFalse(handoff.keyboardArrived())
        XCTAssertFalse(handoff.timedOut(), "Le délai de secours ne rejoue pas un relais déjà fait")
    }

    func test_keyboardReturn_noKeyboardAfterTheWait_panelStillLeaves() {
        var handoff = ComposerPanelKeyboardReturn()
        handoff.request()
        XCTAssertTrue(handoff.timedOut(), "Clavier physique : aucun clavier ne monte, le panneau part quand même")
        XCTAssertFalse(handoff.keyboardArrived())
    }

    func test_holdsKeyboardSpace_openPanel_keyboardSlidesOverIt_unlessAPanelFieldTypes() {
        XCTAssertTrue(ComposerPanelArrival.holdsKeyboardSpace(open: true, fieldFocused: false),
                      "Panneau ouvert : le clavier qui monte ou descend glisse sur lui, la barre ne bouge pas")
        XCTAssertFalse(ComposerPanelArrival.holdsKeyboardSpace(open: true, fieldFocused: true),
                       "Un champ DU panneau tape : le clavier soulève la barre et le panneau rapetisse (#22866)")
        XCTAssertFalse(ComposerPanelArrival.holdsKeyboardSpace(open: false, fieldFocused: false))
    }

    func test_dockedKeyboard_isTheGapTheBarLeavesUnderItself() {
        XCTAssertEqual(ComposerPanelHeightLaw.dockedKeyboardHeight(windowHeight: 874, barMaxY: 534, ownBottomPadding: 4), 336)
        XCTAssertNil(ComposerPanelHeightLaw.dockedKeyboardHeight(windowHeight: 874, barMaxY: 874, ownBottomPadding: 4))
    }

    func test_restingKeyboard_prefersTheDockedGap_overTheKeyboardFrame() {
        XCTAssertEqual(ComposerPanelHeightLaw.restingKeyboard(docked: 325, frame: 336), 325,
                       "Le champ se reposait 11 pt plus haut avec le panneau qu'avec le clavier")
    }

    func test_restingKeyboard_ignoresAGapThatIsNotTheKeyboard() {
        XCTAssertEqual(ComposerPanelHeightLaw.restingKeyboard(docked: nil, frame: 336), 336)
        XCTAssertEqual(ComposerPanelHeightLaw.restingKeyboard(docked: 120, frame: 336), 336,
                       "Un hôte qui soulève lui-même la barre (story) ne mesure pas le clavier")
    }

    // MARK: - VoiceOver : monter et descendre d'une détente

    func test_step_movesOneOfferedDetent() {
        XCTAssertEqual(phone().step(from: .compact, up: true), .medium)
        XCTAssertEqual(phone().step(from: .large, up: true), .large)
        XCTAssertEqual(phone().step(from: .medium, up: false), .compact)
        XCTAssertEqual(phone().step(from: .compact, up: false), .compact)
    }

    // MARK: - Le doigt porte le panneau

    private func dragged(_ translation: CGFloat) -> ComposerPanelHandleTrack {
        var track = ComposerPanelHandleTrack()
        track.drag(translation)
        return track
    }

    func test_height_followsTheFinger_betweenTheFloorAndTheLargeDetent() {
        let detents = phone()
        XCTAssertEqual(dragged(-60).height(from: .compact, in: detents), 396, "vers le haut, 1 pour 1")
        XCTAssertEqual(dragged(-2000).height(from: .compact, in: detents), detents.height(.large), "jamais au-delà de la grande")
        XCTAssertEqual(dragged(50).height(from: .medium, in: detents), detents.height(.medium) - 50)
        XCTAssertEqual(dragged(2000).height(from: .compact, in: detents), ComposerPanelHandleLaw.minimumHeight,
                       "une rangée reste visible sous le doigt")
        XCTAssertEqual(ComposerPanelHandleTrack().height(from: .large, in: detents), detents.height(.large))
    }

    func test_release_returnsTheTrackToZero_andDecidesByTheDetents() {
        var track = dragged(-200)
        XCTAssertEqual(track.release(from: .compact, translation: -200, predicted: -220, in: phone()), .detent(.large))
        XCTAssertEqual(track, ComposerPanelHandleTrack())
    }
}
