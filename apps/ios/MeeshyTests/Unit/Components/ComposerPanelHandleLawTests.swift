import XCTest
@testable import Meeshy

/// La poignée du panneau d'ajout porte le panneau au doigt et rend la
/// décision aux détentes (`ComposerPanelDetentsTests`, #22694). Ce fichier
/// garde le CÂBLAGE : la photothèque complète ne s'ouvre plus par la poignée.
final class ComposerPanelHandleLawTests: XCTestCase {

    func test_interrupt_returnsToZero() {
        var track = ComposerPanelHandleTrack()
        track.drag(-30)
        track.interrupt()
        XCTAssertEqual(track, ComposerPanelHandleTrack())
    }

    // MARK: - Câblage

    /// La photothèque complète a exactement deux appelants dans la barre : la
    /// tuile « + » de la bande et « Toute la photothèque » — plus la poignée,
    /// qui ne fait que porter le panneau entre ses détentes (décision 1 du 2026-12-07).
    func test_grabHandle_carriesThePanel_andNeverOpensTheLibrary() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let components = root.appendingPathComponent("Meeshy/Features/Main/Components")
        let bar = try String(contentsOf: components.appendingPathComponent("UniversalComposerBar+Attachments.swift"), encoding: .utf8)
        let handle = AppSourceGuard.stripComments(try String(contentsOf: components.appendingPathComponent("ComposerPanelGrabHandle.swift"), encoding: .utf8))
        XCTAssertEqual(
            bar.components(separatedBy: "openFullPhotoLibrary(preselecting:").count - 1, 2,
            "La photothèque complète a exactement 2 appelants dans la barre : la tuile « + » de la bande et le relais de sa sélection"
        )
        XCTAssertFalse(handle.contains("onOpenLibrary"), "La poignée n'ouvre plus la photothèque")
        XCTAssertTrue(
            handle.contains(".onChanged { drag.track.drag(") && handle.contains(".release(from:"),
            "Le geste montre au doigt puis délègue la décision aux détentes, sans réimplémenter de seuil"
        )
        XCTAssertTrue(
            handle.contains("DragGesture(minimumDistance: 10, coordinateSpace: .global)"),
            "La poignée monte avec le tiroir : lu dans son espace local, le doigt perd la moitié de sa course (mesuré au simulateur, 11 pt pour 34)"
        )
        XCTAssertTrue(
            handle.contains(".highPriorityGesture(handleDrag)"),
            "Sans highPriority, le DragGesture global d'expandedComposer gagne l'arbitrage"
        )
        XCTAssertTrue(handle.contains(".accessibilityAdjustableAction"),
                      "VoiceOver monte et descend d'une détente sans le geste")
    }
}
