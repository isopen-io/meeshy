import XCTest
import CoreGraphics
@testable import Meeshy

/// **Clavier ↔ panneau sans saut, sur l'hôte qui le permet** (recette 1,
/// critère panneau-geste). Le panneau ne tient la place du clavier que chez un
/// hôte qui laisse SwiftUI lever la barre (le fil) ; un hôte qui la soulève
/// lui-même (lecteur de story) ou la pose dans une feuille garde l'échange
/// d'avant : le panneau cède au clavier sur le ressort du kit.
final class ComposerPanelKeyboardTests: XCTestCase {

    // MARK: - Qui lève la barre : un témoin par hôte

    func test_keyboardMargin_conversation_letsSwiftUILiftTheBar() {
        XCTAssertEqual(ComposerBarHost.conversation.keyboardMargin, .system)
    }

    func test_keyboardMargin_preview_letsSwiftUILiftTheBar() {
        XCTAssertEqual(ComposerBarHost.preview.keyboardMargin, .system)
    }

    func test_keyboardMargin_storyViewer_liftsTheBarItself() {
        XCTAssertEqual(ComposerBarHost.storyViewer.keyboardMargin, .host,
                       "Le lecteur ajoute keyboard.height sous la barre : tenir la place en plus la montait de deux claviers")
    }

    func test_keyboardMargin_mediaReply_keepsTheSpringHandoff() {
        XCTAssertEqual(ComposerBarHost.mediaReply.keyboardMargin, .host)
    }

    func test_keyboardMargin_postDetail_keepsTheSpringHandoff() {
        XCTAssertEqual(ComposerBarHost.postDetail.keyboardMargin, .host)
    }

    func test_keyboardMargin_feedComments_keepsTheSpringHandoff() {
        XCTAssertEqual(ComposerBarHost.feedComments.keyboardMargin, .host)
    }

    func test_keyboardMargin_profileQuick_keepsTheSpringHandoff() {
        XCTAssertEqual(ComposerBarHost.profileQuick.keyboardMargin, .host)
    }

    func test_keyboardMargin_absentHost_failsClosedOnTheSpringHandoff() {
        XCTAssertEqual(ComposerKeyboardMargin.unannounced, .host,
                       "Un hôte qui ne dit rien ne doit pas hériter d'une marge que SwiftUI ne lui applique pas")
    }

    // MARK: - Le câblage : chaque hôte se déclare, la barre lit la déclaration

    private static let racine = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent()

    private func source(_ chemin: String) throws -> String {
        AppSourceGuard.stripComments(try String(contentsOf: Self.racine.appendingPathComponent(chemin), encoding: .utf8))
    }

    func test_everyHostOfTheBar_declaresItself() throws {
        let hosts: [(String, String)] = [
            ("Meeshy/Features/Main/Views/ConversationLayers/ConversationComposerLayers.swift", ".modifier(ComposerBarHostDeclaration(host: .conversation))"),
            ("Meeshy/Features/Main/Components/ComposerBarPreviewLaunch.swift", ".modifier(ComposerBarHostDeclaration(host: .preview))"),
            ("Meeshy/Features/Stories/Views/StoryViewerView+CanvasComposerBar.swift", ".modifier(ComposerBarHostDeclaration(host: .storyViewer))"),
            ("Meeshy/Features/Main/Views/MediaReplyComposerBar.swift", ".modifier(ComposerBarHostDeclaration(host: .mediaReply))"),
            ("Meeshy/Features/Main/Views/PostDetailView+CommentComposer.swift", ".modifier(ComposerBarHostDeclaration(host: .postDetail))"),
            ("Meeshy/Features/Main/Views/FeedCommentsSheet+Composer.swift", ".modifier(ComposerBarHostDeclaration(host: .feedComments))"),
            ("Meeshy/Features/Contacts/ProfileQuickComposer.swift", ".modifier(ComposerBarHostDeclaration(host: .profileQuick))"),
        ]
        for (path, call) in hosts {
            XCTAssertTrue(try source(path).contains(call), "\(path) doit poser \(call)")
        }
        XCTAssertEqual(hosts.count, ComposerBarHost.allCases.count, "Un hôte ajouté se déclare et reçoit son témoin")
    }

    func test_bar_readsTheHostMargin_beforeHoldingTheKeyboardSpace() throws {
        let attachments = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift")
        XCTAssertTrue(attachments.contains("resolve(keyboardShown: keyboardShown, margin: keyboardMargin)"),
                      "L'arrivée du panneau lit la marge déclarée par l'hôte")
        XCTAssertTrue(attachments.contains("panelKeyboard.awaitKeyboard(margin: keyboardMargin)"),
                      "L'attente du clavier lit la marge déclarée par l'hôte")
        let layout = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("holdsKeyboardSpace(open: showAttachOptions, fieldFocused: panelFieldFocused, margin: keyboardMargin)"),
                      "La tenue de place (ignoresSafeArea) lit la marge déclarée par l'hôte")
        XCTAssertTrue(layout.contains("panelKeyboard.probe.observe"), "La géométrie ne fait que noter : aucune écriture d'état par image")
        XCTAssertFalse(layout.contains("recordDockedKeyboard"), "L'écart ne se relève plus pendant l'animation du clavier")
        let law = try source("Meeshy/Features/Main/Components/ComposerPanelKeyboardLaw.swift")
        XCTAssertTrue(law.contains("keyboardWillShowNotification"), "Le clavier qui monte prolonge l'attente du panneau")
        XCTAssertTrue(law.contains(".ignoresSafeArea(yieldsToHost ? .keyboard : .all, edges: holdsSpace ? .bottom : [])"))
    }

    // MARK: - Le relais

    @MainActor
    func test_driver_onAHostThatLiftsTheBar_closesAtOnceOnTheSpring() {
        var closes: [ComposerPanelArrival] = []
        ComposerPanelKeyboardDriver().awaitKeyboard(margin: .host) { closes.append($0) }
        XCTAssertEqual(closes, [.rises], "Story, feuilles : le panneau cède au clavier qui monte, sans l'attendre")
    }

    @MainActor
    func test_driver_onASystemHost_waitsForTheKeyboard_thenLeavesWithIt() {
        var closes: [ComposerPanelArrival] = []
        let driver = ComposerPanelKeyboardDriver()
        driver.awaitKeyboard(margin: .system) { closes.append($0) }
        XCTAssertEqual(closes, [], "Le fil : le panneau reste sous le clavier qui monte")
        driver.keyboardDidShow(panelOpen: true) { closes.append($0) }
        XCTAssertEqual(closes, [.ridesKeyboard])
    }

    @MainActor
    func test_driver_keyboardWithoutRequest_leavesThePanelAlone() {
        var closes: [ComposerPanelArrival] = []
        ComposerPanelKeyboardDriver().keyboardDidShow(panelOpen: true) { closes.append($0) }
        XCTAssertEqual(closes, [])
    }

    // MARK: - Arrivée du panneau

    func test_arrival_keyboardShown_onASystemHost_ridesTheKeyboard() {
        let arrival = ComposerPanelArrival.resolve(keyboardShown: true, margin: .system)
        XCTAssertEqual(arrival, .ridesKeyboard)
        XCTAssertFalse(arrival.animatesLayout, "Le clavier s'en va sur SA courbe ; un ressort de plus creusait la barre de ~200 pt")
    }

    func test_arrival_keyboardShown_onAHostThatLiftsTheBar_risesWithTheSpring() {
        let arrival = ComposerPanelArrival.resolve(keyboardShown: true, margin: .host)
        XCTAssertEqual(arrival, .rises, "L'hôte compte encore le clavier : un panneau posé d'un coup dépassait vers le haut")
    }

    func test_arrival_noKeyboard_risesWithTheKitSpring() {
        XCTAssertEqual(ComposerPanelArrival.resolve(keyboardShown: false, margin: .system), .rises)
        XCTAssertEqual(ComposerPanelArrival.resolve(keyboardShown: false, margin: .host), .rises)
    }

    func test_motionKey_ridingTheKeyboard_neverTriggersTheImplicitSpring() {
        XCTAssertEqual(ComposerPanelArrival.motionKey(open: true, arrival: .ridesKeyboard),
                       ComposerPanelArrival.motionKey(open: false, arrival: .ridesKeyboard))
        XCTAssertNotEqual(ComposerPanelArrival.motionKey(open: true, arrival: .rises),
                          ComposerPanelArrival.motionKey(open: false, arrival: .rises))
    }

    // MARK: - Tenue de place

    func test_holdsKeyboardSpace_openPanelOnASystemHost_keyboardSlidesOverIt_unlessAPanelFieldTypes() {
        XCTAssertTrue(ComposerPanelArrival.holdsKeyboardSpace(open: true, fieldFocused: false, margin: .system))
        XCTAssertFalse(ComposerPanelArrival.holdsKeyboardSpace(open: true, fieldFocused: true, margin: .system),
                       "Un champ DU panneau tape : le clavier soulève la barre et le panneau rapetisse (#22866)")
        XCTAssertFalse(ComposerPanelArrival.holdsKeyboardSpace(open: false, fieldFocused: false, margin: .system))
    }

    func test_holdsKeyboardSpace_onAHostThatLiftsTheBar_never() {
        XCTAssertFalse(ComposerPanelArrival.holdsKeyboardSpace(open: true, fieldFocused: false, margin: .host),
                       "Le lecteur de story ajoute déjà la hauteur du clavier sous la barre")
    }

    func test_waitsForKeyboard_onlyOnASystemHost() {
        XCTAssertTrue(ComposerPanelKeyboardReturn.waitsForKeyboard(margin: .system))
        XCTAssertFalse(ComposerPanelKeyboardReturn.waitsForKeyboard(margin: .host),
                       "Ailleurs le panneau part sur le ressort pendant que le clavier monte, comme avant")
    }

    // MARK: - Le panneau attend le clavier

    func test_keyboardReturn_panelLeavesOnlyWhenTheKeyboardArrives_once() {
        var handoff = ComposerPanelKeyboardReturn()
        XCTAssertFalse(handoff.keyboardArrived(), "Un clavier qui monte sans demande ne ferme pas le panneau")
        handoff.request()
        XCTAssertTrue(handoff.keyboardArrived())
        XCTAssertFalse(handoff.keyboardArrived())
        XCTAssertFalse(handoff.timedOut(), "Le délai de secours ne rejoue pas un relais déjà fait")
    }

    func test_keyboardReturn_noKeyboardAfterTheWait_panelStillLeaves() {
        var handoff = ComposerPanelKeyboardReturn()
        handoff.request()
        XCTAssertTrue(handoff.timedOut(), "Clavier physique : aucun clavier ne monte, le panneau part quand même")
        XCTAssertFalse(handoff.keyboardArrived())
    }

    func test_keyboardReturn_aKeyboardStillRisingAfterTheWait_keepsThePanelUntilItLands() {
        var handoff = ComposerPanelKeyboardReturn()
        handoff.request()
        XCTAssertTrue(handoff.keyboardWillShow(), "Le clavier annonce sa montée : l'attente passe au plafond long")
        XCTAssertFalse(handoff.timedOut(), "Premier clavier à froid, plus lent que 900 ms : le panneau ne part pas sous lui")
        XCTAssertTrue(handoff.keyboardArrived(), "Il part quand le clavier est posé")
    }

    func test_keyboardReturn_aKeyboardThatNeverLands_stillReleasesThePanelAtTheCap() {
        var handoff = ComposerPanelKeyboardReturn()
        handoff.request()
        _ = handoff.keyboardWillShow()
        XCTAssertTrue(handoff.risingTimedOut())
        XCTAssertFalse(handoff.keyboardArrived())
        XCTAssertGreaterThan(ComposerPanelKeyboardReturn.risingCap, ComposerPanelKeyboardReturn.wait)
    }

    func test_keyboardReturn_willShowWithoutRequest_changesNothing() {
        var handoff = ComposerPanelKeyboardReturn()
        XCTAssertFalse(handoff.keyboardWillShow())
        XCTAssertFalse(handoff.risingTimedOut())
    }

    // MARK: - L'écart sous la barre, relevé clavier posé

    @MainActor
    func test_dockedProbe_settlesOnTheLastObservedGap_notAnInterruptedOne() {
        let probe = ComposerDockedKeyboardProbe()
        probe.observe(barMaxY: 700)
        probe.observe(barMaxY: 534)
        XCTAssertEqual(probe.settle(focused: true, panelOpen: false, margin: .system, windowHeight: 874, ownBottomPadding: 4), 336)
    }

    @MainActor
    func test_dockedProbe_ignoresAnUnfocusedField_anOpenPanel_andAHostThatLiftsTheBar() {
        let probe = ComposerDockedKeyboardProbe()
        probe.observe(barMaxY: 534)
        XCTAssertNil(probe.settle(focused: false, panelOpen: false, margin: .system, windowHeight: 874, ownBottomPadding: 4))
        XCTAssertNil(probe.settle(focused: true, panelOpen: true, margin: .system, windowHeight: 874, ownBottomPadding: 4))
        XCTAssertNil(probe.settle(focused: true, panelOpen: false, margin: .host, windowHeight: 874, ownBottomPadding: 4))
    }

    @MainActor
    func test_dockedProbe_withoutObservation_settlesNothing() {
        XCTAssertNil(ComposerDockedKeyboardProbe().settle(focused: true, panelOpen: false, margin: .system,
                                                          windowHeight: 874, ownBottomPadding: 4))
    }

    func test_dockedKeyboard_isTheGapTheBarLeavesUnderItself() {
        XCTAssertEqual(ComposerPanelHeightLaw.dockedKeyboardHeight(windowHeight: 874, barMaxY: 534, ownBottomPadding: 4), 336)
        XCTAssertNil(ComposerPanelHeightLaw.dockedKeyboardHeight(windowHeight: 874, barMaxY: 874, ownBottomPadding: 4))
    }

    func test_restingKeyboard_prefersTheDockedGap_overTheKeyboardFrame() {
        XCTAssertEqual(ComposerPanelHeightLaw.restingKeyboard(docked: 325, frame: 336), 325)
    }

    func test_restingKeyboard_ignoresAGapThatIsNotTheKeyboard() {
        XCTAssertEqual(ComposerPanelHeightLaw.restingKeyboard(docked: nil, frame: 336), 336)
        XCTAssertEqual(ComposerPanelHeightLaw.restingKeyboard(docked: 120, frame: 336), 336)
    }
}
