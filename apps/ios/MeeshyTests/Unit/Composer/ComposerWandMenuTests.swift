import XCTest
import MeeshySDK
@testable import Meeshy

/// **La baguette** (#24355) — un témoin par critère du § E de
/// `docs/product/barre-de-saisie-une-ligne/README.md`.
final class ComposerWandMenuTests: XCTestCase {

    private typealias Menu = ComposerWandMenu

    private func combo(_ flags: MessageEffectFlags = [], ephemeral: EphemeralChoice? = nil) -> Menu.Combo {
        Menu.Combo(flags: flags, ephemeral: ephemeral)
    }

    private func rows(_ page: Menu.Page = .root, current: Menu.Combo = Menu.Combo(flags: [], ephemeral: nil),
                      recents: [Menu.Combo] = [], offer: Menu.Offer = .everything) -> [Menu.Row] {
        Menu.rows(page: page, current: current, recents: recents, offer: offer)
    }

    private func isolatedDefaults() -> UserDefaults {
        let suite = "ComposerWandMenuTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return defaults
    }

    // MARK: - E1. Le menu

    func test_rows_root_protectionsThenTwoSubmenus() {
        XCTAssertEqual(rows(), [
            .header(.root),
            .toggle(.ephemeral, checked: false),
            .toggle(Menu.protections[1], checked: false),
            .toggle(Menu.protections[2], checked: false),
            .submenu(.appearance, armed: 0),
            .submenu(.continuous, armed: 0),
        ])
    }

    func test_rows_root_clearAllOnlyWhenAnEffectIsChecked() {
        XCTAssertFalse(rows().contains(.clearAll))
        XCTAssertEqual(rows(current: combo([.confetti])).last, .clearAll, "E1 : le dernier item.")
    }

    func test_rows_root_recentHereOnlyWithRecents() {
        XCTAssertFalse(rows().contains(.submenu(.recent, armed: 0)))
        XCTAssertTrue(rows(recents: [combo([.glow])]).contains(.submenu(.recent, armed: 0)))
    }

    func test_rows_submenus_startWithBackThenTheirEffects() {
        XCTAssertEqual(rows(.appearance).first, .back)
        XCTAssertEqual(rows(.appearance).count, 1 + Menu.appearances.count)
        XCTAssertEqual(rows(.continuous).count, 1 + Menu.continuous.count)
    }

    func test_rows_submenu_countsWhatIsArmedInIt() {
        XCTAssertTrue(rows(current: combo([.shake, .zoom, .glow])).contains(.submenu(.appearance, armed: 2)))
    }

    func test_rows_recent_listsAtMostThreeCombos() {
        let recents = [combo([.glow]), combo([.shake]), combo([.zoom]), combo([.pulse])]
        XCTAssertEqual(rows(.recent, recents: recents), [.back] + recents.prefix(3).map(Menu.Row.recent))
    }

    func test_rows_hostWithoutProtections_dropsTheProtectionSection() {
        let offer = Menu.Offer(ephemeral: false, blur: false, viewOnce: false, appearance: false, continuous: true)
        XCTAssertEqual(rows(offer: offer), [.submenu(.continuous, armed: 0)], "Une ligne sans action n'est pas posée.")
    }

    // MARK: - E2. Chaque item a son icône

    func test_everyEffect_hasASymbol() {
        for effect in Menu.orderedEffects { XCTAssertFalse(effect.symbol.isEmpty, "\(effect)") }
    }

    func test_comboSymbol_isTheSymbolOfItsFirstEffect() {
        XCTAssertEqual(combo([.confetti, .glow], ephemeral: .afterRead).symbol, MessageProtectionSymbols.ephemeral)
        XCTAssertEqual(combo([.glow, .confetti]).symbol, "party.popper", "Apparition avant En continu.")
        XCTAssertEqual(combo().symbol, Menu.wandSymbol)
    }

    // MARK: - E3. Seul l'éphémère a des options

    func test_optionsBar_onlyForEphemeralWhileTheMenuIsOpen() {
        XCTAssertTrue(Menu.showsOptionsBar(menuOpen: true, current: combo(ephemeral: Menu.defaultEphemeral)))
        XCTAssertFalse(Menu.showsOptionsBar(menuOpen: false, current: combo(ephemeral: Menu.defaultEphemeral)))
        XCTAssertFalse(Menu.showsOptionsBar(menuOpen: true, current: combo([.blurred, .confetti])))
    }

    func test_toggling_ephemeral_armsTheDefaultDurationThenDisarms() {
        let armed = Menu.toggling(.ephemeral, in: combo(), defaultEphemeral: Menu.defaultEphemeral)
        XCTAssertEqual(armed.ephemeralChoice, Menu.defaultEphemeral)
        XCTAssertNil(Menu.toggling(.ephemeral, in: armed, defaultEphemeral: Menu.defaultEphemeral).ephemeralChoice)
    }

    func test_toggling_blurAndViewOnce_excludeEachOther() {
        let blurred = Menu.toggling(Menu.protections[1], in: combo([.viewOnce]), defaultEphemeral: Menu.defaultEphemeral)
        XCTAssertEqual(blurred.effectFlags, [.blurred])
    }

    // MARK: - E4. L'appui long réapplique la dernière combinaison, avec ses options

    func test_messageFlags_applyingACombo_keepsTheTextSizeAndOnlyItsEffects() {
        let textSize = MessageEffectFlags(rawValue: 1 << MessageTextScale.shift)
        let current: MessageEffectFlags = [.shake, textSize]
        let applied = Menu.messageFlags(applying: combo([.glow, .blurred], ephemeral: .afterRead), over: current)
        XCTAssertEqual(applied, [.glow, textSize], "Le flou est une bascule de la barre, pas un drapeau du message.")
    }

    func test_combo_ignoresTextSizeAndEphemeralBits() {
        let textSize = MessageEffectFlags(rawValue: 1 << MessageTextScale.shift)
        XCTAssertEqual(combo([.ephemeral, .confetti, textSize]).effectFlags, [.confetti])
    }

    // MARK: - E5. Le compte des effets

    func test_count_ephemeralCountsForOne() {
        XCTAssertEqual(combo([.blurred, .confetti], ephemeral: .afterRead).count, 3)
        XCTAssertEqual(combo().count, 0)
    }

    // MARK: - E6. Les récents, sur l'appareil, par conversation

    func test_recording_putsTheLastComboFirstWithoutDuplicates() {
        let a = combo([.glow]), b = combo([.shake]), c = combo([.zoom]), d = combo([.pulse])
        XCTAssertEqual(Menu.recording(a, into: [b, a, c]), [a, b, c])
        XCTAssertEqual(Menu.recording(d, into: [a, b, c]), [d, a, b])
        XCTAssertEqual(Menu.recording(combo(), into: [a]), [a], "Un message sans effet n'efface pas les récents.")
    }

    func test_store_keepsCombosPerConversation() {
        let store = ComposerWandRecentsStore(defaults: isolatedDefaults())
        let a = combo([.glow], ephemeral: .duration(.oneMinute))
        store.record(a, scope: "c1")
        XCTAssertEqual(store.recents(scope: "c1"), [a])
        XCTAssertEqual(store.recents(scope: "c1").first?.ephemeralChoice, .duration(.oneMinute), "E4 : ses options.")
        XCTAssertTrue(store.recents(scope: "c2").isEmpty)
    }
}
