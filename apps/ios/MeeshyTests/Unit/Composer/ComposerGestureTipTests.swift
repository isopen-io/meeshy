import XCTest
@testable import Meeshy

/// **L'astuce des appuis longs (G6, #24358).**
@MainActor
final class ComposerGestureTipTests: XCTestCase {

    private func freshDefaults(_ name: String = #function) -> UserDefaults {
        let suite = "ComposerGestureTipTests.\(name)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return defaults
    }

    func test_lines_sayTheSixHiddenGestures_inTheBoardOrder() {
        XCTAssertEqual(ComposerGestureTip.lines.map(\.key), [
            "composer.gestureTip.plus", "composer.gestureTip.mic", "composer.gestureTip.wand",
            "composer.gestureTip.emoji", "composer.gestureTip.mention", "composer.gestureTip.fold"
        ])
        XCTAssertTrue(ComposerGestureTip.lines.allSatisfy { !$0.symbol.isEmpty }, "chaque ligne a son icône")
    }

    func test_memory_neverSeen_showsTheTip() {
        let memory = ComposerGestureTipMemory(defaults: freshDefaults())
        XCTAssertTrue(ComposerGestureTip.shows(seen: memory.seen))
    }

    func test_memory_understood_isKeptOnTheDevice_andTheTipNeverReturns() {
        let defaults = freshDefaults()
        ComposerGestureTipMemory(defaults: defaults).markSeen()

        let reopened = ComposerGestureTipMemory(defaults: defaults)
        XCTAssertFalse(ComposerGestureTip.shows(seen: reopened.seen))
    }

    func test_card_isMountedOnTheConversationComposer() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let core = try AppSourceGuard.stripComments(String(contentsOf: root.appendingPathComponent(
            "Meeshy/Features/Main/Views/ConversationLayers/ConversationComposerLayers.swift"), encoding: .utf8))
        XCTAssertTrue(core.contains(".modifier(ComposerGestureTipHost("), "G6 : l'astuce paraît à l'ouverture d'une conversation")
    }
}
