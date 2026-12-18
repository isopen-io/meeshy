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

    /// Le menu système a son propre retour : un sous-menu ne porte que ses effets.
    func test_rows_submenus_listOnlyTheirEffects() {
        XCTAssertEqual(rows(.appearance).count, Menu.appearances.count)
        XCTAssertEqual(rows(.continuous).count, Menu.continuous.count)
    }

    func test_rows_submenu_countsWhatIsArmedInIt() {
        XCTAssertTrue(rows(current: combo([.shake, .zoom, .glow])).contains(.submenu(.appearance, armed: 2)))
    }

    func test_rows_recent_listsAtMostThreeCombos() {
        let recents = [combo([.glow]), combo([.shake]), combo([.zoom]), combo([.pulse])]
        XCTAssertEqual(rows(.recent, recents: recents), recents.prefix(3).map(Menu.Row.recent))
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

    /// Retour porteur (#24574) : l'éphémère redevient une bascule du menu, et l'armer rouvre le rail de ses
    /// durées dans la bande, comme avant ; le désarmer ou tout effacer le ferme, le reste ne le touche pas.
    func test_ephemeralRail_opensWhenTheWandArmsEphemeral() {
        XCTAssertTrue(Menu.ephemeralRail(after: .toggle(.ephemeral, checked: false), wasOpen: false))
        XCTAssertFalse(Menu.ephemeralRail(after: .toggle(.ephemeral, checked: true), wasOpen: true))
        XCTAssertFalse(Menu.ephemeralRail(after: .clearAll, wasOpen: true))
        XCTAssertTrue(Menu.ephemeralRail(after: .toggle(Menu.protections[1], checked: false), wasOpen: true))
        XCTAssertFalse(Menu.ephemeralRail(after: .toggle(Menu.protections[1], checked: false), wasOpen: false))
    }

    func test_ephemeralDurations_liveInTheBandRail_notInTheMenu() throws {
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerOneLineControls.swift"))
        XCTAssertFalse(controls.contains("EphemeralChoice.menu"), "le menu n'offre plus les durées")
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"))
        XCTAssertTrue(layout.contains("optionsOpen: ephemeralRailOpen"))
        XCTAssertTrue(layout.contains("ephemeralDurationPicker.padding(.top, Self.railTopInset)"))
        let rail = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerEphemeralDurationRail.swift"))
        XCTAssertTrue(rail.contains("choice.wrappedValue = duration; onChosen()"), "#24592 : un choix referme le rail")
        let protections = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Protections.swift"))
        XCTAssertTrue(protections.contains("oneLine.ephemeralRail = false"))
    }

    /// Retour porteur du 2026-12-18 : la baguette ouvre le MENU SYSTÈME, comme la langue, et le dit à la barre.
    func test_wand_opensTheSystemMenu_likeTheLanguage() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let controls = AppSourceGuard.stripComments(try String(contentsOf: root.appendingPathComponent(
            "Meeshy/Features/Main/Components/ComposerOneLineControls.swift"), encoding: .utf8))
        XCTAssertTrue(controls.contains("struct ComposerWandMenuButton: View"))
        XCTAssertFalse(controls.contains("ComposerWandMenuPanel"), "plus de menu dessiné dans la bande")
        XCTAssertTrue(controls.contains("rows.onAppear { onPresentationChange(true) }.onDisappear { onPresentationChange(false) }"), "la barre sait que le menu est ouvert")
        XCTAssertEqual(controls.components(separatedBy: "reported(").count - 1, 2, "le menu et ses sous-menus le disent")
        let language = AppSourceGuard.stripComments(try String(contentsOf: root.appendingPathComponent(
            "Meeshy/Features/Main/Components/ComposerLanguageMenu.swift"), encoding: .utf8))
        XCTAssertTrue(language.contains(".onAppear { onPresentationChange?(true) }"), "la langue aussi")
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
