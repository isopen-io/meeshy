import XCTest
@testable import Meeshy

/// Navigation gestuelle déterministe du viewer de stories (spec 2026-07-25).
///
/// Quatre règles :
/// 1. Swipe BAS → quitte la story (animation suivant le geste, annulation au retour).
/// 2. Swipe HAUT → plein écran. Swipe BAS en plein écran → sort du plein écran
///    (il ne quitte PAS la story : la règle 2 prime sur la règle 1).
/// 3. Double tap → pause. Cantonné à une bande CENTRALE pour que le tap de
///    navigation, geste le plus fréquent, reste immédiat sur les bords.
/// 4. Swipe GAUCHE/DROITE → groupe voisin, cube suivant le geste.
///
/// Zones horizontales retenues : 30 % / 40 % / 30 %.
@MainActor
final class StoryGestureNavigationTests: XCTestCase {

    private let width: CGFloat = 400   // zones : [0,120[ · [120,280[ · [280,400]

    // MARK: - Zones de tap

    func test_zone_leftEdge_isPrevious() {
        XCTAssertEqual(StoryTapZone.zone(forX: 0, width: width), .previous)
        XCTAssertEqual(StoryTapZone.zone(forX: 119, width: width), .previous)
    }

    func test_zone_center_isCenter() {
        XCTAssertEqual(StoryTapZone.zone(forX: 120, width: width), .center)
        XCTAssertEqual(StoryTapZone.zone(forX: 200, width: width), .center)
        XCTAssertEqual(StoryTapZone.zone(forX: 279, width: width), .center)
    }

    func test_zone_rightEdge_isNext() {
        XCTAssertEqual(StoryTapZone.zone(forX: 280, width: width), .next)
        XCTAssertEqual(StoryTapZone.zone(forX: 400, width: width), .next)
    }

    /// Largeur nulle ou négative : aucune division, on retombe sur `.next`
    /// (comportement historique du bord).
    func test_zone_degenerateWidth_doesNotDivideByZero() {
        XCTAssertEqual(StoryTapZone.zone(forX: 10, width: 0), .next)
        XCTAssertEqual(StoryTapZone.zone(forX: 10, width: -5), .next)
    }

    // MARK: - Tap simple : immédiat sur les bords, inerte au centre

    private func playingContext() -> StoryGestureContext {
        StoryGestureContext(holdActive: false, isPaused: false,
                            isResumingTap: false, isComposerEngaged: false)
    }

    func test_touchUp_leftZone_navigatesPreviousImmediately() {
        let action = StoryGestureDecisions.decideTouchUp(
            context: playingContext(), touchStartX: 40, width: width,
            elapsed: 0.05, holdThreshold: 0.2)
        XCTAssertEqual(action, .navigatePrevious)
    }

    func test_touchUp_rightZone_navigatesNextImmediately() {
        let action = StoryGestureDecisions.decideTouchUp(
            context: playingContext(), touchStartX: 360, width: width,
            elapsed: 0.05, holdThreshold: 0.2)
        XCTAssertEqual(action, .navigateNext)
    }

    /// Le tap simple au centre ne navigue pas : la bande centrale est réservée
    /// au double tap. Sans cela, le premier tap d'un double tap ferait avancer
    /// la story avant que le second n'arrive.
    func test_touchUp_centerZone_doesNotNavigate() {
        let action = StoryGestureDecisions.decideTouchUp(
            context: playingContext(), touchStartX: 200, width: width,
            elapsed: 0.05, holdThreshold: 0.2)
        XCTAssertEqual(action, .none)
    }

    // MARK: - Double tap

    func test_doubleTap_inCenterZone_togglesPause() {
        let action = StoryGestureDecisions.decideDoubleTap(
            context: playingContext(), touchStartX: 200, width: width)
        XCTAssertEqual(action, .togglePause)
    }

    /// Sur les bords, le double tap n'a pas de sens : les deux taps ont déjà
    /// navigué immédiatement.
    func test_doubleTap_outsideCenterZone_isIgnored() {
        XCTAssertEqual(
            StoryGestureDecisions.decideDoubleTap(
                context: playingContext(), touchStartX: 40, width: width),
            .none)
        XCTAssertEqual(
            StoryGestureDecisions.decideDoubleTap(
                context: playingContext(), touchStartX: 360, width: width),
            .none)
    }

    func test_doubleTap_whenComposerEngaged_dismissesComposer() {
        let ctx = StoryGestureContext(holdActive: false, isPaused: false,
                                      isResumingTap: false, isComposerEngaged: true)
        XCTAssertEqual(
            StoryGestureDecisions.decideDoubleTap(context: ctx, touchStartX: 200, width: width),
            .dismissComposer)
    }

    // MARK: - Décisions verticales

    func test_vertical_swipeUp_whenWindowed_entersFullscreen() {
        let action = StoryVerticalGestureDecisions.decide(
            translationY: -90, predictedY: -150, isFullscreen: false, threshold: 60)
        XCTAssertEqual(action, .enterFullscreen)
    }

    /// Déjà en plein écran, le swipe haut n'a plus rien à activer.
    func test_vertical_swipeUp_whenFullscreen_isNone() {
        let action = StoryVerticalGestureDecisions.decide(
            translationY: -90, predictedY: -150, isFullscreen: true, threshold: 60)
        XCTAssertEqual(action, .none)
    }

    /// Règle 2 prime sur règle 1 : en plein écran, le swipe bas sort du plein
    /// écran au lieu de quitter la story.
    func test_vertical_swipeDown_whenFullscreen_exitsFullscreenNotViewer() {
        let action = StoryVerticalGestureDecisions.decide(
            translationY: 90, predictedY: 150, isFullscreen: true, threshold: 60)
        XCTAssertEqual(action, .exitFullscreen)
    }

    func test_vertical_swipeDown_whenWindowed_dismissesViewer() {
        let action = StoryVerticalGestureDecisions.decide(
            translationY: 90, predictedY: 150, isFullscreen: false, threshold: 60)
        XCTAssertEqual(action, .dismissViewer)
    }

    /// Sous le seuil et sans élan suffisant, le geste est annulé : la vue
    /// revient à sa position initiale.
    func test_vertical_belowThreshold_cancels() {
        XCTAssertEqual(
            StoryVerticalGestureDecisions.decide(
                translationY: 20, predictedY: 30, isFullscreen: false, threshold: 60),
            .cancel)
        XCTAssertEqual(
            StoryVerticalGestureDecisions.decide(
                translationY: -20, predictedY: -30, isFullscreen: false, threshold: 60),
            .cancel)
    }

    /// Un flick court mais rapide valide via la translation prédite.
    func test_vertical_shortButFastFlick_validatesViaPrediction() {
        XCTAssertEqual(
            StoryVerticalGestureDecisions.decide(
                translationY: 30, predictedY: 400, isFullscreen: false, threshold: 60),
            .dismissViewer)
        XCTAssertEqual(
            StoryVerticalGestureDecisions.decide(
                translationY: -30, predictedY: -400, isFullscreen: false, threshold: 60),
            .enterFullscreen)
    }
}

// MARK: - Spec gestuelle révisée (2026-07-25)

/// Reprise de lecture et double tap se disputent la bande centrale : si un
/// simple toucher au centre relance la story, le PREMIER tap d'un double tap
/// relance avant que le second n'arrive — « double tap relance » devient alors
/// impossible. Les bords, eux, doivent rester immédiats.
@MainActor
final class StoryPausedTouchDownTests: XCTestCase {

    private let width: CGFloat = 400   // zones : [0,120[ · [120,280[ · [280,400]

    private func pausedContext() -> StoryGestureContext {
        StoryGestureContext(holdActive: false, isPaused: true,
                            isResumingTap: false, isComposerEngaged: false)
    }

    func test_touchDown_whenPaused_onLeftEdge_resumes() {
        XCTAssertEqual(
            StoryGestureDecisions.decideTouchDown(
                context: pausedContext(), touchStartX: 40, width: width),
            .resumeFromPause)
    }

    func test_touchDown_whenPaused_onRightEdge_resumes() {
        XCTAssertEqual(
            StoryGestureDecisions.decideTouchDown(
                context: pausedContext(), touchStartX: 360, width: width),
            .resumeFromPause)
    }

    /// Le cœur de la règle : au centre, le touch-down ne reprend PAS.
    func test_touchDown_whenPaused_inCenterBand_doesNotResume() {
        XCTAssertEqual(
            StoryGestureDecisions.decideTouchDown(
                context: pausedContext(), touchStartX: 200, width: width),
            .none)
    }

    func test_touchDown_whilePlaying_neverResumes() {
        let playing = StoryGestureContext(holdActive: false, isPaused: false,
                                          isResumingTap: false, isComposerEngaged: false)
        XCTAssertEqual(
            StoryGestureDecisions.decideTouchDown(
                context: playing, touchStartX: 40, width: width),
            .none)
    }

    func test_touchDown_whenComposerEngaged_neverResumes() {
        let composing = StoryGestureContext(holdActive: false, isPaused: true,
                                            isResumingTap: false, isComposerEngaged: true)
        XCTAssertEqual(
            StoryGestureDecisions.decideTouchDown(
                context: composing, touchStartX: 40, width: width),
            .none)
    }
}

/// Le long-press est un TOGGLE : il met en pause et masque les contrôleurs, un
/// second long-press rend la lecture ET les contrôleurs. Sans cette garde, il
/// redeviendrait un « hold to pause » à sens unique.
@MainActor
final class StoryLongPressToggleGuardTests: XCTestCase {

    /// La garde ne peut PAS s'ancrer sur l'indentation littérale du bloc : elle
    /// épinglait `"holdActive = false\n" + 40 espaces + "isLongPressPaused = false"`,
    /// c'est-à-dire la profondeur exacte des closures qui l'entourent. Tout
    /// remaniement du point d'attache gestuel (il y en a eu un le 2026-07-26)
    /// la faisait tomber en accusant un comportement pourtant intact. On isole
    /// donc le bloc d'armement, on retire les commentaires — l'un d'eux décrit
    /// le toggle mot pour mot — et on normalise les blancs : ce qui est
    /// verrouillé est la BASCULE, pas sa mise en page.
    func test_longPressArming_togglesInsteadOfAlwaysPausing() throws {
        let source = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent()   // Stories
                .deletingLastPathComponent()   // Features
                .deletingLastPathComponent()   // MeeshyTests
                .deletingLastPathComponent()   // ios
                .appendingPathComponent("Meeshy/Features/Stories/Views/StoryGestureOverlayView.swift"),
            encoding: .utf8
        )

        guard let armStart = source.range(of: "holdArmingTask = Task { @MainActor in"),
              let armEnd = source.range(of: "// ===== DRAG IN PROGRESS =====",
                                        range: armStart.upperBound..<source.endIndex) else {
            return XCTFail("bloc d'armement du long-press introuvable")
        }
        let armingCode = String(source[armStart.upperBound..<armEnd.lowerBound])
            .split(separator: "\n", omittingEmptySubsequences: false)
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: " ")
            .split(separator: " ", omittingEmptySubsequences: true)
            .joined(separator: " ")

        XCTAssertTrue(armingCode.contains("if isLongPressPaused {"),
                      "le long-press doit tester l'état de pause pour basculer")
        XCTAssertTrue(
            armingCode.contains("if isLongPressPaused { holdActive = false isLongPressPaused = false"),
            "un second long-press doit rendre la lecture"
        )
        XCTAssertTrue(
            armingCode.contains("} else { holdActive = true isLongPressPaused = true"),
            "le premier long-press doit poser la pause"
        )
    }
}

/// Directive user 2026-07-25 : une surface du reader se referme « en touchant
/// n'importe où sur l'écran ou lorsque la story termine ». Sans ce contrat, taper
/// à côté d'un strip ouvert faisait AVANCER la story au lieu de le refermer.
@MainActor
final class StoryReaderFeatureDismissGuardTests: XCTestCase {

    private func source(_ file: String) throws -> String {
        try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent()   // Stories
                .deletingLastPathComponent()   // Features
                .deletingLastPathComponent()   // MeeshyTests
                .deletingLastPathComponent()   // ios
                .appendingPathComponent(AppSourceGuard.featureViewPath(file)),
            encoding: .utf8
        )
    }

    /// Le toucher doit court-circuiter TOUTE autre décision, y compris la
    /// navigation prev/next.
    func test_touchDown_dismissesActiveFeatureBeforeAnythingElse() throws {
        let code = try source("StoryGestureOverlayView.swift")
        guard let touchDown = code.range(of: "// ===== TOUCH DOWN ====="),
              let context = code.range(of: "let ctx = StoryGestureContext(") else {
            return XCTFail("structure de l'overlay gestuel inattendue")
        }
        let block = String(code[touchDown.lowerBound..<context.lowerBound])

        XCTAssertTrue(block.contains("if hasActiveFeature {"),
                      "la fermeture doit être évaluée dès le touch-down")
        XCTAssertTrue(block.contains("onDismissActiveFeature()"),
                      "le touch-down doit refermer la surface ouverte")
    }

    /// Toutes les surfaces partagent le même contrat — en oublier une ferait
    /// réapparaître le comportement inégal que la directive corrige.
    func test_viewerTracksEveryReaderSurface() throws {
        let code = try source("StoryViewerView+ReaderState.swift")
        guard let range = code.range(of: "var hasActiveReaderFeature: Bool") else {
            return XCTFail("hasActiveReaderFeature introuvable")
        }
        let block = String(code[range.lowerBound...].prefix(640))

        for surface in ["showLanguageOptions", "showFullLanguagePicker",
                        "showEmojiStrip", "showFullEmojiPicker", "showCommentsOverlay"] {
            XCTAssertTrue(block.contains(surface),
                          "\(surface) doit compter comme une surface du reader")
        }
    }

    /// Un changement de slide referme aussi tout : une surface laissée ouverte se
    /// retrouverait posée sur la story SUIVANTE.
    func test_startTimer_closesEverySurface() throws {
        let code = try source("StoryViewerView+Content.swift")
        guard let range = code.range(of: "func startTimer() {") else {
            return XCTFail("startTimer introuvable")
        }
        let block = String(code[range.lowerBound...].prefix(1200))

        for surface in ["showCommentsOverlay = false", "showLanguageOptions = false",
                        "showEmojiStrip = false", "showFullEmojiPicker = false"] {
            XCTAssertTrue(block.contains(surface), "startTimer doit remettre à zéro : \(surface)")
        }
    }
}

// MARK: - Le chrome du lecteur : UNE loi (#21966)

/// Directive porteur du 2026-12-05 (`docs/product/meeshy-reader-modele.md`
/// § « Les deux gestes du lecteur de stories ») : chrome visible ⇔ ni session
/// plein écran, ni pause d'appui long. Aucun geste ne révèle le chrome en plein
/// écran — l'appui long y rendait le chrome, par une bascule inversée.
@MainActor
final class StoryReaderChromeLawTests: XCTestCase {

    private func code(_ file: String) throws -> String {
        AppSourceGuard.stripComments(try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent()   // Stories
                .deletingLastPathComponent()   // Features
                .deletingLastPathComponent()   // MeeshyTests
                .deletingLastPathComponent()   // ios
                .appendingPathComponent("Meeshy/Features/Stories/Views/" + file),
            encoding: .utf8
        ))
    }

    /// La table entière : le chrome ne se voit que dans UNE des quatre cases.
    func test_chrome_isVisible_onlyOutsideFullscreen_andOutsideAHoldPause() {
        XCTAssertTrue(StoryReaderChromeLaw.isVisible(isFullscreenSession: false, isHoldPaused: false))
        XCTAssertFalse(StoryReaderChromeLaw.isVisible(isFullscreenSession: false, isHoldPaused: true),
                       "l'appui long fige ET masque le chrome")
        XCTAssertFalse(StoryReaderChromeLaw.isVisible(isFullscreenSession: true, isHoldPaused: false),
                       "le plein écran masque le chrome")
        XCTAssertFalse(StoryReaderChromeLaw.isVisible(isFullscreenSession: true, isHoldPaused: true),
                       "l'appui long en plein écran ne RÉVÈLE PAS le chrome — c'était le défaut")
    }

    /// Le témoin de rang : en plein écran, la pause d'appui long ne change RIEN
    /// au chrome, dans aucun sens. L'ancienne bascule rendait `true` ici.
    func test_inFullscreen_theHoldPause_neverChangesTheChrome() {
        XCTAssertEqual(StoryReaderChromeLaw.isVisible(isFullscreenSession: true, isHoldPaused: true),
                       StoryReaderChromeLaw.isVisible(isFullscreenSession: true, isHoldPaused: false))
    }

    /// L'overlay de gestes ne sait plus rien du chrome ni du plein écran : il
    /// dit qu'un appui long a figé, une fois, dans la branche qui pose la pause.
    func test_theGestureOverlay_neverWritesTheChrome_itReportsTheFreeze() throws {
        let overlay = try code("StoryGestureOverlayView.swift")
        XCTAssertFalse(overlay.contains("onChromeVisibilityChange"),
                       "le callback de bascule du chrome ne doit pas revenir")
        XCTAssertFalse(overlay.contains("isFullscreenStorySession"),
                       "l'overlay n'a pas à connaître la session plein écran : il n'inverse plus rien")
        XCTAssertFalse(overlay.contains("chromeVisible"))
        XCTAssertEqual(overlay.components(separatedBy: "onLongPressFreeze()").count - 1, 1,
                       "un seul site : la pause posée par l'appui long")
        let normalized = overlay.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        XCTAssertTrue(normalized.contains("holdActive = true isLongPressPaused = true onLongPressFreeze()"),
                      "le gel se dit là où l'appui long pose la pause — pas à la reprise")
    }

    /// Un seul site écrit `chromeVisible`, et il applique le verdict de la loi.
    func test_theChrome_isWrittenAtOneSite_fromTheLaw() throws {
        let files = ["StoryViewerView.swift", "StoryViewerView+Canvas.swift", "StoryViewerView+Canvas+Layers.swift",
                     "StoryViewerView+Header.swift", "StoryViewerView+Sidebar.swift",
                     "StoryViewerView+Content.swift", "StoryViewerView+Content+Gestures.swift",
                     "StoryViewerView+CanvasComposerLayer.swift", "StoryViewerView+PlaybackHold.swift",
                     "StoryGestureOverlayView.swift"]
        let writes = try files
            .map { try code($0).components(separatedBy: "chromeVisible = ").count - 1 }
            .reduce(0, +)
        XCTAssertEqual(writes, 1, "`chromeVisible` ne s'écrit que dans `StoryPauseAndChromeEffects`")

        let hold = try code("StoryViewerView+PlaybackHold.swift")
        let start = try XCTUnwrap(hold.range(of: "struct StoryPauseAndChromeEffects: ViewModifier {"))
        let end = try XCTUnwrap(hold.range(of: "extension View {", range: start.upperBound..<hold.endIndex))
        let effects = String(hold[start.upperBound..<end.lowerBound])
        XCTAssertTrue(effects.contains(
            "StoryReaderChromeLaw.isVisible(isFullscreenSession: isFullscreenSession, isHoldPaused: isHoldPaused)"))
        XCTAssertTrue(effects.contains(".adaptiveOnChange(of: chromeLawVisible) { _, visible in"),
                      "le chrome suit chaque changement du verdict de la loi")
        XCTAssertTrue(effects.contains("chromeVisible = visible"))
        XCTAssertTrue(effects.contains("if !paused, isHoldPaused { isHoldPaused = false }"),
                      "toute reprise (appui long, toucher de bord, double tap, changement de story) lève la pause d'appui long")

        let viewer = try code("StoryViewerView.swift")
        XCTAssertTrue(viewer.contains(".modifier(StoryPauseAndChromeEffects(explicitPause: isLongPressPaused, isFullscreenSession: isFullscreenStorySession, isHoldPaused: $isHoldPaused, chromeVisible: $chromeVisible))"))
        XCTAssertTrue(viewer.contains("onLongPressFreeze: { noteLongPressFreeze() }"))
        let gestures = try code("StoryViewerView+Content+Gestures.swift")
        let freeze = try XCTUnwrap(gestures.range(of: "func noteLongPressFreeze() {"))
        XCTAssertTrue(gestures[freeze.upperBound...].prefix(80).contains("isHoldPaused = true"),
                      "le gel de l'appui long marque la pause d'appui long")
    }

    /// Ni le plein écran par le geste, ni celui du menu ne posent le chrome :
    /// ils n'écrivent que la session, et la loi en dérive le reste.
    func test_enteringFullscreen_writesOnlyTheSession() throws {
        let gestures = try code("StoryViewerView+Content+Gestures.swift")
        XCTAssertTrue(gestures.contains("func setFullscreenSession(_ enabled: Bool) {"))
        XCTAssertFalse(gestures.contains("chromeVisible"))
        XCTAssertFalse(try code("StoryViewerView+Header.swift").contains("chromeVisible"))
    }

    /// En plein écran le menu « … » est masqué avec le chrome, et le glisser
    /// vers le bas n'existe ni pour VoiceOver ni pour Switch Control : le canvas
    /// offre « Quitter le plein écran » en action d'accessibilité, pendant la
    /// session seulement, à côté de « Story suivante / précédente ».
    func test_theCanvas_offersAnAccessibilityExit_onlyDuringTheFullscreenSession() throws {
        let hold = try code("StoryViewerView+PlaybackHold.swift")
        let start = try XCTUnwrap(hold.range(of: "struct StoryFullscreenExitAction: ViewModifier {"))
        let end = try XCTUnwrap(hold.range(of: "extension View {", range: start.upperBound..<hold.endIndex))
        let action = String(hold[start.upperBound..<end.lowerBound])
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        XCTAssertTrue(action.contains("content.accessibilityActions { if isFullscreenSession { Button(String(localized: \"story.viewer.fullscreen.exit\""),
                      "l'action n'existe que pendant la session, sous le libellé du menu")
        XCTAssertTrue(action.contains("{ exit() }"))

        let canvas = try code("StoryViewerView+Canvas.swift")
        let previous = try XCTUnwrap(canvas.range(of: "\"story.viewer.a11y.previous\""))
        let mounted = String(canvas[previous.upperBound...].prefix(1200))
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        XCTAssertTrue(mounted.contains(
            ".modifier(StoryFullscreenExitAction(isFullscreenSession: isFullscreenStorySession) { isFullscreenStorySession = false })"),
            "montée sur l'élément du canvas, juste après les actions de navigation, et elle quitte la session")
        XCTAssertEqual(canvas.components(separatedBy: "StoryFullscreenExitAction(").count - 1, 1)
    }

    /// Le double tap reste une pause qui ne touche pas au chrome : il bascule
    /// la pause sans marquer une pause d'appui long.
    func test_theDoubleTap_pausesWithoutTouchingTheChrome() throws {
        let canvas = try code("StoryViewerView+Canvas.swift")
        let start = try XCTUnwrap(canvas.range(of: "onTogglePause: {"))
        let end = try XCTUnwrap(canvas.range(of: "hasActiveFeature:", range: start.upperBound..<canvas.endIndex))
        let block = String(canvas[start.upperBound..<end.lowerBound])
        XCTAssertTrue(block.contains("isLongPressPaused.toggle()"))
        XCTAssertFalse(block.contains("isHoldPaused"))
        XCTAssertFalse(block.contains("onLongPressFreeze"))
    }
}

// MARK: - #25565 — le lecteur se pilote au clavier (iPad, clavier physique)

final class StoryReaderKeyboardTests: XCTestCase {

    func test_command_escape_inFullscreen_exitsTheSessionOnly() {
        XCTAssertEqual(StoryReaderKeyboard.command(for: .escape, isFullscreenSession: true, isRightToLeft: false),
                       .exitFullscreen)
    }

    func test_command_escape_outsideFullscreen_closesTheReader() {
        XCTAssertEqual(StoryReaderKeyboard.command(for: .escape, isFullscreenSession: false, isRightToLeft: false),
                       .close)
    }

    func test_command_arrows_leftToRight_followTheReadingDirection() {
        XCTAssertEqual(StoryReaderKeyboard.command(for: .rightArrow, isFullscreenSession: false, isRightToLeft: false), .next)
        XCTAssertEqual(StoryReaderKeyboard.command(for: .leftArrow, isFullscreenSession: true, isRightToLeft: false), .previous)
    }

    func test_command_arrows_rightToLeft_areMirrored() {
        XCTAssertEqual(StoryReaderKeyboard.command(for: .leftArrow, isFullscreenSession: false, isRightToLeft: true), .next)
        XCTAssertEqual(StoryReaderKeyboard.command(for: .rightArrow, isFullscreenSession: false, isRightToLeft: true), .previous)
    }

    /// Pendant la frappe d'un commentaire, les flèches déplacent le curseur et
    /// Échap appartient au champ : aucune touche ne change de story ni ne ferme.
    func test_command_whileTyping_answersNothing() {
        for key in StoryReaderKeyboard.Key.allCases {
            for isFullscreenSession in [false, true] {
                XCTAssertNil(StoryReaderKeyboard.command(for: key, isFullscreenSession: isFullscreenSession,
                                                         isRightToLeft: false, isTyping: true))
                XCTAssertNotNil(StoryReaderKeyboard.command(for: key, isFullscreenSession: isFullscreenSession,
                                                            isRightToLeft: false, isTyping: false))
            }
        }
    }

    func test_theCanvas_mountsTheShortcuts_besideTheAccessibilityActions() throws {
        let canvas = MyStoriesSourceCorpus.strippingComments(try MyStoriesSourceCorpus.text(
            of: "Meeshy/Features/Stories/Views/StoryViewerView+Canvas.swift"))
        XCTAssertEqual(canvas.components(separatedBy: ".modifier(StoryReaderKeyboardShortcuts(").count - 1, 1)
        XCTAssertTrue(canvas.contains("isTyping: isComposerEngaged"), "la frappe d'un commentaire garde ses touches")
        let hold = MyStoriesSourceCorpus.strippingComments(try MyStoriesSourceCorpus.text(
            of: "Meeshy/Features/Stories/Views/StoryViewerView+PlaybackHold.swift"))
        XCTAssertTrue(hold.contains(".keyboardShortcut(key.equivalent, modifiers: [])"))
        XCTAssertTrue(hold.contains(".accessibilityHidden(true)"), "les raccourcis ne doublent pas les actions VoiceOver")
    }
}
