import XCTest
@testable import Meeshy

/// Le clavier ne part que sur un lancé fort vers le bas (#26167) — et le
/// bouton « retour en bas » ne se replie pas avec le reste (#8002).
/// Miroir de `apps/web/src/lib/view/keyboard-first.test.ts`.
final class KeyboardFirstScrollTests: XCTestCase {

    func test_dismissesKeyboard_onlyAStrongFlickTowardOlder() {
        for (velocity, expected) in [(0, false), (300, false), (1_200, false), (2_499, false), (2_500, true), (6_000, true),
                                     (-1_200, false), (-6_000, false)] as [(CGFloat, Bool)] {
            XCTAssertEqual(KeyboardFirstScroll.dismissesKeyboard(keyboardOpen: true, velocityTowardOlder: velocity), expected, "\(velocity) pt/s")
        }
    }

    func test_dismissesKeyboard_keyboardClosed_nothingToDismiss() {
        XCTAssertFalse(KeyboardFirstScroll.dismissesKeyboard(keyboardOpen: false, velocityTowardOlder: 6_000))
    }

    func test_chromeMayCollapse_gestureStartedWithKeyboard_neverCollapses() {
        XCTAssertFalse(KeyboardFirstScroll.chromeMayCollapse(keyboardOpenAtGestureStart: true, keyboardOpen: true))
        XCTAssertFalse(KeyboardFirstScroll.chromeMayCollapse(keyboardOpenAtGestureStart: true, keyboardOpen: false),
                       "le premier défilement ne fait que fermer le clavier, même une fois le clavier parti")
    }

    func test_chromeMayCollapse_keyboardOpenedMidGesture_holds() {
        XCTAssertFalse(KeyboardFirstScroll.chromeMayCollapse(keyboardOpenAtGestureStart: false, keyboardOpen: true))
    }

    func test_chromeMayCollapse_keyboardClosedThroughout_collapses() {
        XCTAssertTrue(KeyboardFirstScroll.chromeMayCollapse(keyboardOpenAtGestureStart: false, keyboardOpen: false))
    }

    // MARK: - La porte du fil (état + notifications système)

    @MainActor
    private func makeGate() -> (KeyboardFirstScrollGate, NotificationCenter, () -> Int) {
        let center = NotificationCenter()
        var dismissals = 0
        let gate = KeyboardFirstScrollGate(notificationCenter: center, dismissKeyboard: { dismissals += 1 })
        return (gate, center, { dismissals })
    }

    @MainActor
    func test_gate_keyboardUp_ordinaryScroll_keepsTheKeyboard_andCollapsesNothing() {
        let (gate, center, dismissals) = makeGate()
        center.post(name: UIResponder.keyboardWillShowNotification, object: nil)
        for velocity in [0, 0.4, 1.2, 2.4, -1.2, -6] as [CGFloat] {
            gate.gestureBegan()
            gate.gestureEnded(velocityY: velocity)
            XCTAssertEqual(dismissals(), 0, "\(velocity) pt/ms")
            XCTAssertFalse(gate.chromeMayCollapse)
        }
    }

    @MainActor
    func test_gate_keyboardUp_strongFlickTowardOlder_dismissesOnce_andCollapsesNothing() {
        let (gate, center, dismissals) = makeGate()
        center.post(name: UIResponder.keyboardWillShowNotification, object: nil)
        gate.gestureBegan()
        gate.gestureEnded(velocityY: 3)
        gate.gestureEnded(velocityY: 3)
        XCTAssertEqual(dismissals(), 1)
        XCTAssertFalse(gate.chromeMayCollapse, "ce geste ne replie rien d'autre")

        center.post(name: UIResponder.keyboardWillHideNotification, object: nil)
        gate.gestureBegan()
        XCTAssertTrue(gate.chromeMayCollapse, "le geste suivant, clavier fermé, replie comme avant")
    }

    @MainActor
    func test_gate_keyboardDown_collapsesAsBefore_withoutDismissing() {
        let (gate, _, dismissals) = makeGate()
        gate.gestureBegan()
        gate.gestureEnded(velocityY: 6)
        XCTAssertEqual(dismissals(), 0)
        XCTAssertTrue(gate.chromeMayCollapse)
    }

    /// Le panneau d'ajout tient la place du clavier : il suit la même règle.
    @MainActor
    func test_gate_panelOpen_closesOnlyOnAStrongFlick() {
        let center = NotificationCenter()
        var closures = 0
        let gate = KeyboardFirstScrollGate(notificationCenter: center, dismissKeyboard: {}, closeAddPanel: { closures += 1 })
        center.post(name: ComposerAddPanelPresence.didChange, object: nil, userInfo: [ComposerAddPanelPresence.isOpenKey: true])
        gate.gestureBegan()
        gate.gestureEnded(velocityY: 1.2)
        XCTAssertEqual(closures, 0)
        gate.gestureBegan()
        gate.gestureEnded(velocityY: 3)
        XCTAssertEqual(closures, 1)
        XCTAssertFalse(gate.chromeMayCollapse, "ce geste ne replie rien d'autre")
    }

    @MainActor
    func test_gate_panelClosed_strongFlick_leavesThePanelAlone() {
        let center = NotificationCenter()
        var closures = 0
        let gate = KeyboardFirstScrollGate(notificationCenter: center, dismissKeyboard: {}, closeAddPanel: { closures += 1 })
        center.post(name: ComposerAddPanelPresence.didChange, object: nil, userInfo: [ComposerAddPanelPresence.isOpenKey: true])
        center.post(name: ComposerAddPanelPresence.didChange, object: nil, userInfo: [ComposerAddPanelPresence.isOpenKey: false])
        gate.gestureBegan()
        gate.gestureEnded(velocityY: 6)
        XCTAssertEqual(closures, 0)
        XCTAssertTrue(gate.chromeMayCollapse)
    }

    /// La barre annonce son panneau et obéit à la fermeture du fil.
    func test_bar_announcesItsPanel_andClosesItOnTheThreadsRequest() throws {
        let bar = try normalized("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        XCTAssertTrue(bar.contains("ComposerAddPanelPresence.announce(isOpen:"), "le fil doit savoir que le panneau est ouvert")
        XCTAssertTrue(bar.contains("ComposerAddPanelPresence.close"), "un lancé fort du fil ferme le panneau")
    }

    // MARK: - Structure

    private static var iosRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    }

    private func normalized(_ relativePath: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.text(at: Self.iosRoot.appendingPathComponent(relativePath)))
            .components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
    }

    func test_host_gatesTheChromeAndDismissesTheKeyboard_throughTheGate() throws {
        let code = try normalized("Meeshy/Features/Main/Views/MessageListViewController.swift")
        XCTAssertTrue(code.contains("keyboardFirst.gestureBegan()"),
                      "l'état du clavier est retenu au DÉBUT du geste")
        XCTAssertTrue(code.contains("keyboardFirst.gestureEnded(velocityY: velocity.y)"),
                      "seule la vitesse du lâcher peut fermer le clavier")
        XCTAssertTrue(code.contains("} ) && keyboardFirst.chromeMayCollapse)"),
                      "le repli du chrome passe par la règle « clavier d'abord »")
        XCTAssertTrue(code.contains("collectionView.keyboardDismissMode = .none"),
                      "un doigt qui atteint le clavier ne l'emmène pas")
    }

    func test_scrollToBottomButton_doesNotFollowTheScrollCollapse() throws {
        let code = try normalized("Meeshy/Features/Main/Views/ConversationLayers/ConversationBodyStage.swift")
        XCTAssertEqual(code.components(separatedBy: ".hiddenTowardsEdge(hidesComposerChrome, .bottom)").count - 1, 1,
                       "seul le composeur glisse vers le bas ; la bulle « retour en bas » reste (#8002)")
    }
}
