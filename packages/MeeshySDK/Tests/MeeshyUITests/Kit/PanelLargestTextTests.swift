import SwiftUI
import Testing
@testable import MeeshyUI

/// #26555 — au plus grand texte, la croix du panneau tient dans sa cible et les années dans leur marge.
@Suite("Le panneau au plus grand texte")
@MainActor
struct PanelLargestTextTests {

    private func photo(_ view: some View, at type: DynamicTypeSize) throws -> Data {
        let renderer = ImageRenderer(content: view.dynamicTypeSize(type))
        renderer.scale = 2
        return try #require(renderer.uiImage?.pngData())
    }

    @Test("la croix grandit avec le texte, puis s'arrête avant le bord de sa cible")
    func exit_staysInItsTarget() throws {
        let cross = MeeshyPanelExitButton(MeeshyPanelExit(label: "Fermer", perform: {}))
        #expect(try photo(cross, at: .xSmall) != photo(cross, at: .xxxLarge))
        #expect(try photo(cross, at: .xxxLarge) == photo(cross, at: .accessibility5))
    }

    @Test("les années restent lisibles dans la marge, qui ne grandit pas")
    func years_stayReadableInTheMargin() throws {
        let marks = MeeshyAddPanelMarks(
            marks: [2026, 2025, 2024].map { MeeshyAddPanelMark(id: "\($0)", label: "Mai \($0)", section: "\($0)") },
            current: "2025", label: "Défiler par date", onJump: { _ in })
        let rail = MeeshyAddPanelScroller(marks: marks, tint: .indigo).frame(height: 400)
        #expect(try photo(rail, at: .large) == photo(rail, at: .accessibility5))
    }
}
