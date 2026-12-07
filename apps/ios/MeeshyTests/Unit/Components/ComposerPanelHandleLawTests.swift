import XCTest
@testable import Meeshy

/// Loi de la poignée du panneau de pièces jointes : tirer vers le haut ouvre la
/// photothèque complète (picker système, onglets Photos / Albums), tirer vers le
/// bas referme le panneau. Miroir de `MessageOverlayDragLawTests` — même
/// grammaire de seuil + vélocité projetée.
final class ComposerPanelHandleLawTests: XCTestCase {

    private func outcome(_ translation: CGFloat, _ predicted: CGFloat) -> ComposerPanelHandleOutcome {
        ComposerPanelHandleLaw.outcome(translation: translation, predicted: predicted)
    }

    // MARK: - Swipe up → photothèque complète

    func test_outcome_swipeUpBeyondThreshold_opensFullLibrary() {
        XCTAssertEqual(outcome(-44, -44), .openFullLibrary)
        XCTAssertEqual(outcome(-120, -120), .openFullLibrary)
    }

    /// Le flick court doit aboutir : sur une poignée de 4 pt, exiger 44 pt de
    /// course franche rendrait le raccourci pénible.
    func test_outcome_shortFlickUpWithVelocity_opensFullLibrary() {
        XCTAssertEqual(outcome(-12, -88), .openFullLibrary)
        XCTAssertEqual(outcome(-20, -200), .openFullLibrary)
    }

    func test_outcome_weakSwipeUp_isIgnored() {
        XCTAssertEqual(outcome(-20, -30), .ignore)
        XCTAssertEqual(outcome(-43.9, -43.9), .ignore)
    }

    // MARK: - Swipe down → fermeture

    func test_outcome_swipeDownBeyondThreshold_closesPanel() {
        XCTAssertEqual(outcome(44, 44), .closePanel)
        XCTAssertEqual(outcome(120, 120), .closePanel)
    }

    func test_outcome_shortFlickDownWithVelocity_closesPanel() {
        XCTAssertEqual(outcome(12, 88), .closePanel)
    }

    // MARK: - Plages disjointes

    /// La vélocité ne compte que dans le sens du drag : un doigt qui descend ne
    /// doit jamais ouvrir la photothèque parce que la projection part vers le
    /// haut.
    func test_outcome_velocityAgainstDragDirection_isIgnored() {
        XCTAssertEqual(outcome(10, -200), .ignore)
        XCTAssertEqual(outcome(-10, 200), .ignore)
    }

    /// Monter franchement puis relâcher vers le bas garde la règle de position :
    /// pour annuler, on redescend sous le seuil AVANT de relâcher.
    func test_outcome_dragUpBeyondThresholdThenFlingDown_stillOpensLibrary() {
        XCTAssertEqual(outcome(-100, 200), .openFullLibrary)
    }

    func test_outcome_noMovement_isIgnored() {
        XCTAssertEqual(outcome(0, 0), .ignore)
    }

    // MARK: - Le tiroir suit le doigt (#21963)

    private func dragged(_ translation: CGFloat) -> ComposerPanelHandleTrack {
        var track = ComposerPanelHandleTrack()
        track.drag(translation)
        return track
    }

    func test_progress_isTheInterpolatedFractionOfTheThreshold() {
        XCTAssertEqual(dragged(-22).progress, -0.5, accuracy: 0.0001)
        XCTAssertEqual(dragged(22).progress, 0.5, accuracy: 0.0001)
        XCTAssertEqual(dragged(-400).progress, -1)
        XCTAssertEqual(dragged(400).progress, 1)
        XCTAssertEqual(ComposerPanelHandleTrack().progress, 0)
    }

    func test_heightDelta_followsTheFinger_withinTheEnvelope() {
        XCTAssertEqual(dragged(-60).heightDelta(resting: 300, expanded: 440), 60, "vers le haut, le tiroir grandit sous le doigt")
        XCTAssertEqual(dragged(-400).heightDelta(resting: 300, expanded: 440), 140, "jamais au-delà de la hauteur étirée")
        XCTAssertEqual(dragged(50).heightDelta(resting: 300, expanded: 440), -50, "vers le bas, il se replie sous le doigt")
        XCTAssertEqual(dragged(400).heightDelta(resting: 300, expanded: 440),
                       -(300 - ComposerPanelHandleLaw.minimumHeight), "une rangée de vignettes reste visible")
        XCTAssertEqual(dragged(40).heightDelta(resting: 80, expanded: 220), 0, "sous le plancher, il ne rétrécit pas")
    }

    func test_release_shortOfTheThreshold_isIgnored_andReturnsToZero() {
        var track = dragged(-30)
        XCTAssertEqual(track.release(translation: -30, predicted: -40), .ignore)
        XCTAssertEqual(track.progress, 0)
        XCTAssertEqual(track.heightDelta(resting: 300, expanded: 440), 0)
    }

    func test_release_pastTheThreshold_decidesAndHandsOver() {
        var up = dragged(-60)
        XCTAssertEqual(up.release(translation: -60, predicted: -80), .openFullLibrary)
        XCTAssertEqual(up.progress, 0, "l'étirement vers la photothèque prend le relais du doigt")
        var down = dragged(60)
        XCTAssertEqual(down.release(translation: 60, predicted: 80), .closePanel)
    }

    func test_interrupt_returnsToZero() {
        var track = dragged(-30)
        track.interrupt()
        XCTAssertEqual(track, ComposerPanelHandleTrack())
    }

    // MARK: - Câblage

    /// Le raccourci n'a de sens que si la poignée route vers le MÊME point
    /// d'entrée que la tuile « + » du strip — sinon on obtient deux chemins
    /// divergents vers la photothèque, dont un seul préserve la sélection.
    func test_grabHandle_routesToTheSameFullLibraryEntryPoint() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let components = root.appendingPathComponent("Meeshy/Features/Main/Components")
        let bar = try String(contentsOf: components.appendingPathComponent("UniversalComposerBar+Attachments.swift"), encoding: .utf8)
        let handle = try String(contentsOf: components.appendingPathComponent("ComposerPanelGrabHandle.swift"), encoding: .utf8)
        XCTAssertEqual(
            bar.components(separatedBy: "openFullPhotoLibrary(preselecting:").count - 1, 2,
            "La photothèque complète a exactement 2 appelants dans la barre : la tuile « + » de la bande et le relais de sa sélection"
        )
        XCTAssertTrue(
            bar.contains("onOpenLibrary: { openFullPhotoLibraryKeepingRecentSelection() }"),
            "La poignée passe par le relais de la sélection, que la porte Galerie partage (#22444)"
        )
        XCTAssertEqual(
            handle.components(separatedBy: "onOpenLibrary()").count - 1, 2,
            "La poignée ouvre la photothèque par un seul relais : son geste et son action VoiceOver"
        )
        XCTAssertTrue(
            handle.contains(".onChanged { track.drag(") && handle.contains(".release(translation: value.translation.height"),
            "Le geste montre au doigt puis délègue la décision à la loi pure, sans réimplémenter de seuil"
        )
        XCTAssertTrue(
            handle.contains("DragGesture(minimumDistance: 10, coordinateSpace: .global)"),
            "La poignée monte avec le tiroir : lu dans son espace local, le doigt perd la moitié de sa course (mesuré au simulateur, 11 pt pour 34)"
        )
        XCTAssertTrue(
            handle.contains(".highPriorityGesture(drag)"),
            "Sans highPriority, le DragGesture global d'expandedComposer gagne l'arbitrage et le swipe-up n'arrive jamais"
        )
    }
}
