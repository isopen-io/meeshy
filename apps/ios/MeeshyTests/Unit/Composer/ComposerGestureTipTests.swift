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

    func test_card_leavesAlone_afterAFewSeconds_exceptUnderVoiceOver() {
        XCTAssertTrue(ComposerGestureTip.leavesAlone(voiceOver: false), "la carte ne reste pas : elle part seule")
        XCTAssertFalse(ComposerGestureTip.leavesAlone(voiceOver: true), "VoiceOver lit à son rythme, la carte attend")
        XCTAssertGreaterThanOrEqual(ComposerGestureTip.displayDuration, .seconds(8), "le temps de lire six lignes")
        XCTAssertLessThanOrEqual(ComposerGestureTip.displayDuration, .seconds(15), "et pas davantage")
    }

    func test_swipeDown_beyondTheThreshold_dismisses_shortOfIt_comesBack() {
        XCTAssertTrue(ComposerGestureTip.swipeDismisses(translation: 80, predicted: 80))
        XCTAssertTrue(ComposerGestureTip.swipeDismisses(translation: 20, predicted: 200), "un geste lancé la renvoie")
        XCTAssertFalse(ComposerGestureTip.swipeDismisses(translation: 30, predicted: 40), "relâchée avant, elle revient")
        XCTAssertFalse(ComposerGestureTip.swipeDismisses(translation: -90, predicted: -90), "vers le haut, rien")
    }

    func test_card_followsTheFinger_downwardOnly() {
        XCTAssertEqual(ComposerGestureTip.offset(translation: 42), 42)
        XCTAssertEqual(ComposerGestureTip.offset(translation: -42), 0)
    }

    /// Le retour porteur : la carte couvrait la barre et « Compris » passait sous le bord de l'écran.
    func test_card_standsAboveTheBar_inTheStack_withItsDismissInTheHeader() throws {
        let tip = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerGestureTip.swift"))
        XCTAssertTrue(tip.contains("VStack(spacing: MeeshySpacing.sm) {\n            if shown {"),
                      "la carte se range AU-DESSUS de la barre, jamais par-dessus")
        XCTAssertFalse(tip.contains(".overlay("), "une surimpression pouvait couvrir la barre et sortir de l'écran")
        let header = try XCTUnwrap(tip.range(of: "HStack(alignment: .firstTextBaseline"))
        let lines = try XCTUnwrap(tip.range(of: "ForEach(ComposerGestureTip.lines"))
        let understood = try XCTUnwrap(tip.range(of: "\"composer.gestureTip.understood\""))
        XCTAssertTrue(header.lowerBound < understood.lowerBound && understood.lowerBound < lines.lowerBound,
                      "« Compris » est en tête, visible quelle que soit la taille du texte")
        XCTAssertTrue(tip.contains(".onTapGesture(perform: onDismiss)"), "un toucher sur la carte la ferme")
        XCTAssertTrue(tip.contains(".accessibilityAction(.escape, onDismiss)"), "le geste d'échappement de VoiceOver la ferme")
        XCTAssertTrue(tip.contains("try await Task.sleep(for: ComposerGestureTip.displayDuration)"), "elle part seule")
        XCTAssertTrue(tip.contains("memory.markSeen()\n            meeshyWithMotion"), "vue une fois, elle ne revient plus")
    }
}
