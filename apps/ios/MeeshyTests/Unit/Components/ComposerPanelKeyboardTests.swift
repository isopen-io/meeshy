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
            ("Meeshy/Features/Contacts/ProfileQuickComposer.swift", "host: .profileQuick"),
            ("Meeshy/Features/Bring/BringReplyComposer.swift", "host: .bringReply"),
        ]
        for (path, call) in hosts {
            XCTAssertTrue(try source(path).contains(call), "\(path) doit poser \(call)")
        }
        XCTAssertTrue(try source("Meeshy/Features/Contacts/QuickComposerBar.swift").contains(".modifier(ComposerBarHostDeclaration(host: host))"))
        XCTAssertEqual(hosts.count, ComposerBarHost.allCases.count, "Un hôte ajouté se déclare et reçoit son témoin")
    }

    // MARK: - Le relais

    @MainActor
    func test_driver_whenThePanelDoesNotWait_closesAtOnceOnTheSpring() {
        var closes: [ComposerPanelArrival] = []
        ComposerPanelKeyboardDriver().awaitKeyboard(waits: false) { closes.append($0) }
        XCTAssertEqual(closes, [.rises], "Story, feuilles : le panneau cède au clavier qui monte, sans l'attendre")
    }

    @MainActor
    func test_driver_whenThePanelWaits_closesWithTheArrivalTheKeyboardAllows() {
        var closes: [ComposerPanelArrival] = []
        let driver = ComposerPanelKeyboardDriver(sleep: { _ in false })
        driver.awaitKeyboard(waits: true) { closes.append($0) }
        XCTAssertEqual(closes, [], "Le fil : le panneau reste sous le clavier qui monte")
        driver.keyboardDidShow(panelOpen: true, arrival: .rises) { closes.append($0) }
        XCTAssertEqual(closes, [.rises], "Un panneau plus haut que le clavier redescend sur le ressort, jamais d'un coup")
    }

    @MainActor
    func test_driver_keyboardWithoutRequest_leavesThePanelAlone() {
        var closes: [ComposerPanelArrival] = []
        ComposerPanelKeyboardDriver().keyboardDidShow(panelOpen: true, arrival: .ridesKeyboard) { closes.append($0) }
        XCTAssertEqual(closes, [])
    }

    @MainActor
    func test_driver_staleWaitOfAPreviousRequest_doesNotCloseTheNextOne() async {
        let clock = ManualClock()
        var closes: [ComposerPanelArrival] = []
        let driver = ComposerPanelKeyboardDriver(sleep: clock.sleep)
        driver.awaitKeyboard(waits: true) { closes.append($0) }
        await clock.settle()
        driver.keyboardDidShow(panelOpen: true, arrival: .ridesKeyboard) { closes.append($0) }
        driver.awaitKeyboard(waits: true) { closes.append($0) }
        await clock.settle()
        await clock.fire(0)
        XCTAssertEqual(closes, [.ridesKeyboard], "Le délai de la demande précédente ne conclut pas la suivante")
        await clock.fire(1)
        XCTAssertEqual(closes, [.ridesKeyboard, .rises], "Le délai de la demande en cours la conclut")
    }

    /// #26168 : le panneau et son fond s'effacent quand le clavier DEMANDÉ monte, une seule fois, jamais pour un autre.
    @MainActor
    func test_driver_risingKeyboard_fadesTheWaitingPanelOnce() async {
        let clock = ManualClock()
        var fades = 0
        let driver = ComposerPanelKeyboardDriver(sleep: clock.sleep)
        driver.keyboardWillShow(rising: { fades += 1 }) { _ in }
        XCTAssertEqual(fades, 0, "aucun panneau n'attend ce clavier")
        driver.awaitKeyboard(waits: true) { _ in }
        driver.keyboardWillShow(rising: { fades += 1 }) { _ in }
        driver.keyboardWillShow(rising: { fades += 1 }) { _ in }
        XCTAssertEqual(fades, 1)
    }

    @MainActor
    func test_driver_keyboardLanding_cancelsTheRisingCap() async {
        let clock = ManualClock()
        var closes: [ComposerPanelArrival] = []
        let driver = ComposerPanelKeyboardDriver(sleep: clock.sleep)
        driver.awaitKeyboard(waits: true) { closes.append($0) }
        driver.keyboardWillShow { closes.append($0) }
        await clock.settle()
        driver.keyboardDidShow(panelOpen: true, arrival: .ridesKeyboard) { closes.append($0) }
        driver.awaitKeyboard(waits: true) { closes.append($0) }
        driver.keyboardWillShow { closes.append($0) }
        await clock.settle()
        XCTAssertEqual(clock.waits.count, 4)
        for stale in 0..<3 { await clock.fire(stale) }
        XCTAssertEqual(closes, [.ridesKeyboard], "Le plafond de la demande précédente ne ferme pas le panneau sous le clavier qui monte")
        await clock.fire(3)
        XCTAssertEqual(closes, [.ridesKeyboard, .rises], "Seul le plafond de la demande en cours ferme le panneau")
        XCTAssertEqual(clock.waits.last, ComposerPanelKeyboardReturn.risingCap)
    }

    @MainActor
    func test_driver_panelReopened_forgetsThePendingRequest() async {
        let clock = ManualClock()
        var closes: [ComposerPanelArrival] = []
        let driver = ComposerPanelKeyboardDriver(sleep: clock.sleep)
        driver.awaitKeyboard(waits: true) { closes.append($0) }
        await clock.settle()
        driver.forget()
        await clock.fireAll()
        XCTAssertEqual(closes, [], "Un panneau rouvert ne se referme pas sur le délai d'une demande abandonnée")
        driver.awaitKeyboard(waits: true) { closes.append($0) }
        driver.keyboardDidShow(panelOpen: true, arrival: .ridesKeyboard) { closes.append($0) }
        XCTAssertEqual(closes, [.ridesKeyboard], "La demande suivante n'est pas bloquée par l'abandonnée")
        await clock.settle()
        await clock.fireAll()
    }

    @MainActor
    func test_driver_panelTallerThanTheKeyboard_foldsOntoIt_thenLeavesAtOnce() async {
        let clock = ManualClock()
        var closes: [ComposerPanelArrival] = []
        var folds: [CGFloat?] = []
        let driver = ComposerPanelKeyboardDriver(sleep: clock.sleep)
        let bar = ComposerPanelKeyboardDriver.Bar(
            seam: ComposerPanelKeyboardSeam(margin: .system, compactHeight: 460, keyboardHeight: 313),
            reduceMotion: false, close: { closes.append($0) }, fold: { folds.append($0) })
        driver.awaitKeyboard(bar)
        await clock.settle()
        driver.keyboardDidShow(panelOpen: true, bar)
        await clock.settle()
        XCTAssertEqual(folds, [313], "iPad : le panneau de 460 se replie d'abord sur le clavier de 313")
        XCTAssertEqual(closes, [])
        await clock.fire(1)
        XCTAssertEqual(closes, [.ridesKeyboard], "Replié, il part d'un coup : la barre ne bouge plus")
        XCTAssertEqual(folds, [313, nil])
        await clock.fireAll()
    }

    @MainActor
    func test_driver_panelReopenedDuringTheFold_staysOpen() async {
        let clock = ManualClock()
        var closes: [ComposerPanelArrival] = []
        let driver = ComposerPanelKeyboardDriver(sleep: clock.sleep)
        let bar = ComposerPanelKeyboardDriver.Bar(
            seam: ComposerPanelKeyboardSeam(margin: .system, compactHeight: 460, keyboardHeight: 313),
            reduceMotion: false, close: { closes.append($0) }, fold: { _ in })
        driver.awaitKeyboard(bar)
        driver.keyboardDidShow(panelOpen: true, bar)
        await clock.settle()
        driver.forget()
        await clock.fireAll()
        XCTAssertEqual(closes, [], "Rouvert pendant le repli, le panneau reste")
    }

    // MARK: - Arrivée du panneau

    private func arrival(shown: Bool = true, margin: ComposerKeyboardMargin = .system,
                         compact: CGFloat, keyboard: CGFloat) -> ComposerPanelArrival {
        ComposerPanelArrival.resolve(keyboardShown: shown, margin: margin, compactHeight: compact, keyboardHeight: keyboard)
    }

    func test_arrival_keyboardShown_onASystemHost_panelOfTheKeyboardHeight_ridesTheKeyboard() {
        let ride = arrival(compact: 325, keyboard: 325)
        XCTAssertEqual(ride, .ridesKeyboard)
        XCTAssertFalse(ride.animatesLayout, "Le clavier s'en va sur SA courbe ; un ressort de plus creusait la barre de ~200 pt")
        XCTAssertEqual(arrival(compact: 327, keyboard: 325), .ridesKeyboard, "Deux points d'écart ne se voient pas")
    }

    func test_arrival_iPadFloorAboveTheKeyboard_risesWithTheSpring() {
        XCTAssertEqual(arrival(compact: 460, keyboard: 313), .rises,
                       "iPad : plancher 460 sur un clavier de 313, poser le panneau d'un coup ferait sauter la barre de 147 pt")
    }

    func test_arrival_smallPhoneFloorAboveTheKeyboard_risesWithTheSpring() {
        XCTAssertEqual(arrival(compact: 324, keyboard: 291), .rises, "iPhone SE / mini : plancher 324 sur un clavier de 291")
        XCTAssertEqual(arrival(compact: 325, keyboard: 322), .rises, "Trois points d'écart se voient déjà")
    }

    func test_arrival_ceilingBelowTheKeyboard_risesWithTheSpring() {
        XCTAssertEqual(arrival(compact: 200, keyboard: 290), .rises, "Paysage : le plafond coupe le panneau sous le clavier")
    }

    func test_arrival_keyboardShown_onAHostThatLiftsTheBar_risesWithTheSpring() {
        XCTAssertEqual(arrival(margin: .host, compact: 325, keyboard: 325), .rises,
                       "L'hôte compte encore le clavier : un panneau posé d'un coup dépassait vers le haut")
    }

    func test_arrival_noKeyboard_risesWithTheKitSpring() {
        XCTAssertEqual(arrival(shown: false, compact: 325, keyboard: 325), .rises)
        XCTAssertEqual(arrival(shown: false, margin: .host, compact: 325, keyboard: 325), .rises)
    }

    // MARK: - Clavier posé sous un panneau plus haut

    func test_landing_panelOfTheKeyboardHeight_leavesAtOnce() {
        XCTAssertNil(ComposerPanelKeyboardLanding.foldHeight(arrival: .ridesKeyboard, keyboardHeight: 325))
    }

    func test_landing_iPadPanelTallerThanTheKeyboard_foldsOntoItFirst() {
        XCTAssertEqual(ComposerPanelKeyboardLanding.foldHeight(arrival: .rises, keyboardHeight: 313), 313,
                       "Fermé sur le ressort, le panneau de 460 laissait la barre bondir au-dessus du clavier")
    }

    func test_landing_unknownKeyboard_leavesAsItIs() {
        XCTAssertNil(ComposerPanelKeyboardLanding.foldHeight(arrival: .rises, keyboardHeight: 0))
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
        XCTAssertTrue(ComposerPanelKeyboardReturn.waitsForKeyboard(margin: .system, compactHeight: 325, keyboardHeight: 325))
        XCTAssertFalse(ComposerPanelKeyboardReturn.waitsForKeyboard(margin: .host, compactHeight: 325, keyboardHeight: 325),
                       "Ailleurs le panneau part sur le ressort pendant que le clavier monte, comme avant")
    }

    func test_waitsForKeyboard_panelTallerThanTheKeyboard_stillWaits_theKeyboardSlidesOverIt() {
        XCTAssertTrue(ComposerPanelKeyboardReturn.waitsForKeyboard(margin: .system, compactHeight: 460, keyboardHeight: 313),
                      "iPad : le clavier glisse sur le panneau sans cacher la barre, puis le panneau redescend sur le ressort")
    }

    func test_waitsForKeyboard_panelShorterThanTheKeyboard_leavesAtOnce() {
        XCTAssertFalse(ComposerPanelKeyboardReturn.waitsForKeyboard(margin: .system, compactHeight: 200, keyboardHeight: 290),
                       "Le clavier qui monte sur un panneau plus bas que lui cacherait la barre")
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

/// Une horloge que le témoin avance lui-même : les délais du relais (900 ms, 2,5 s) sans attente réelle.
@MainActor
private final class ManualClock {
    private(set) var waits: [Duration] = []
    private var pending: [CheckedContinuation<Bool, Never>?] = []

    func sleep(_ duration: Duration) async -> Bool {
        waits.append(duration)
        return await withCheckedContinuation { pending.append($0) }
    }

    func settle() async {
        for _ in 0..<20 { await Task.yield() }
    }

    func fire(_ index: Int) async {
        pending[index]?.resume(returning: true)
        pending[index] = nil
        await settle()
    }

    func fireAll() async {
        for index in pending.indices { await fire(index) }
    }
}
