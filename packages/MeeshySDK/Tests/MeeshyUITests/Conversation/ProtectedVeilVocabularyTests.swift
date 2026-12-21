import XCTest
@testable import MeeshyUI

/// #25399 — une vue unique n'a qu'UN vocabulaire : le voile écrit et dit ce
/// que dit la puce scellée (`ViewOnceChip`), le « 1 » cerclé remplaçant le mot
/// « Vue unique » (directive du 2026-09-23). L'indice de #7452 reste.
@MainActor
final class ProtectedVeilVocabularyTests: XCTestCase {

    func test_viewOnceVeilText_estLeMotDeLaPuceScellee() {
        XCTAssertEqual(ProtectedVeilAffordance.viewOnceVeilText, ViewOnceChip.label(for: .sealed))
    }

    func test_viewOnceVeilLabel_estLaPhraseDeLaPuceScellee() {
        XCTAssertEqual(ProtectedVeilAffordance.viewOnceVeilLabel, ViewOnceChip.accessibilityLabel(for: .sealed))
    }

    func test_viewOnceVeilHint_resteDistinctDuLibelle() {
        XCTAssertFalse(ProtectedVeilAffordance.viewOnceVeilHint.isEmpty)
        XCTAssertNotEqual(ProtectedVeilAffordance.viewOnceVeilHint, ProtectedVeilAffordance.viewOnceVeilLabel)
    }

    func test_voile_neRedessinePasSaCapsule() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let code = try String(contentsOf: root.appendingPathComponent(
            "Sources/MeeshyUI/Conversation/ProtectedVeilAffordance.swift"), encoding: .utf8)
        XCTAssertFalse(code.contains("Capsule().fill(.ultraThinMaterial)"))
        XCTAssertTrue(code.contains(".meeshyGlass(in: Capsule())"))
    }
}
