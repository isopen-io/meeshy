import XCTest
import MeeshySDK
@testable import Meeshy

/// **Les effets du message ne s'ouvrent jamais en feuille** (#7967) : depuis
/// #24355 par le menu de la baguette, le menu SYSTÈME depuis le retour porteur
/// du 2026-12-18 ; la rangée d'outils et son panneau d'effets sont partis (A1).
@MainActor
final class ComposerEffectsPanelTests: XCTestCase {

    func test_lesSousMenus_portentLesDixEffetsDApparitionEtContinus() {
        let effets = (ComposerWandMenu.appearances + ComposerWandMenu.continuous).compactMap { effect -> MessageEffectFlags? in
            if case .flag(let flag, _) = effect { return flag }
            return nil
        }
        let attendus: MessageEffectFlags = [.shake, .zoom, .explode, .confetti, .fireworks, .waoo,
                                            .glow, .pulse, .rainbow, .sparkle]
        XCTAssertEqual(effets.reduce(MessageEffectFlags()) { $0.union($1) }, attendus)
        XCTAssertEqual(effets.count, 10)
    }

    func test_laBaguette_ouvreLeMenuSysteme_jamaisUneFeuille() throws {
        let line = try Self.source("Meeshy/Features/Main/Components/UniversalComposerBar+OneLine.swift")
        XCTAssertTrue(line.contains("ComposerWandMenuButton("), "la baguette est le menu système")
        let layout = try Self.source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        XCTAssertFalse(layout.contains("EffectsPickerView("), "plus de panneau d'effets à côté du menu")

        let hôte = try Self.source("Meeshy/Features/Main/Views/ConversationView+Composer.swift")
        XCTAssertFalse(hôte.contains("EffectsPickerView("), "la conversation ne présente plus de feuille des effets")
    }

    func test_lesRails_gardentUneMargeAvecLeBordDuVerre() throws {
        let layout = try Self.source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        let marges = layout.components(separatedBy: ".padding(.top, Self.railTopInset)").count - 1
        XCTAssertEqual(marges, 2, "les bandeaux de réponse/édition (#8417) et le rail de l'éphémère (#24574) s'écartent du bord haut du verre")
    }

    private static func source(_ relative: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(relative), encoding: .utf8)
    }
}
