import XCTest

/// Source-level accessibility guard for the message bubble's translation flag
/// strip — the entry point of the Prisme Linguistique (original + system +
/// regional/custom + device locale, tap to reveal a secondary language inline).
///
/// The active flag is signalled ONLY by visuals: a larger `.caption` font and a
/// colored underline shown when the flag is active. Without a spoken state, a
/// VoiceOver user cannot tell which language is currently displayed on the
/// bubble (WCAG 1.4.1).
///
/// **Cette garde SUIT son hôte (leçon 248i).** La règle vivait dans
/// `BubbleFooter.footerFlagPill` ; elle a DÉMÉNAGÉ dans `LanguageFlagChip`, la
/// source unique que les huit copies de cette puce servent désormais. La garde
/// vérifie donc les deux moitiés — le pied de bulle DÉLÈGUE, et la source
/// unique ANNONCE — plutôt que de se raccourcir à la moitié restée sur place :
/// se contenter d'exiger la délégation la rendrait verte le jour où la source
/// unique perdrait le trait, c'est-à-dire exactement sur la régression qu'elle
/// prétend interdire.
final class BubbleFooterAccessibilityTests: XCTestCase {

    private func appSource(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Views
            .deletingLastPathComponent()   // Unit
            .deletingLastPathComponent()   // MeeshyTests
            .deletingLastPathComponent()   // apps/ios
            .appendingPathComponent(relativePath)
        return try String(contentsOf: url, encoding: .utf8)
    }

    /// #26314 — les drapeaux sous les messages ont laissé la place à la marque de traduction. Les deux moitiés
    /// restent gardées : le pied DÉLÈGUE à la marque partagée, et la marque DIT son verbe (« Voir en français »,
    /// « Voir l'original ») à VoiceOver, qui apprend ainsi quelle version est affichée.
    func test_footer_delegatesToTheSingleTranslationMark() throws {
        let source = try appSource("Meeshy/Features/Main/Views/Bubble/BubbleFooter.swift")
        XCTAssertTrue(
            source.contains("TranslationActionMark("),
            "Le pied de bulle doit servir la marque partagée — réécrire l'action sur place recrée une table de plus."
        )
        XCTAssertTrue(
            source.contains("action: model.translation"),
            "L'action résolue doit être TRANSMISE à la marque : sans elle, la marque annonce toujours la même chose."
        )
        XCTAssertFalse(source.contains("LanguageFlagChip("), "Aucune rangée de drapeaux ne revient à côté de la marque.")
    }

    func test_theMark_saysItsVerbToVoiceOver() throws {
        let mark = try appSource("../../packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyTranslationMark.swift")
        XCTAssertTrue(
            mark.contains(".accessibilityLabel(label ?? words(mode))"),
            "La version affichée ne doit pas tenir qu'à un glyphe (WCAG 1.4.1) : la marque porte son verbe en libellé."
        )
    }

    func test_theFlagChip_announcesWhichLanguageIsDisplayed() throws {
        let chip = try appSource("Meeshy/Features/Main/Components/LanguageFlagChip.swift")
        XCTAssertTrue(
            chip.contains(".accessibilityValue(isActive ? Self.shownValue() : \"\")"),
            "La langue lue ne doit pas tenir qu'à la taille du drapeau et à un "
            + "soulignement de 1,5 pt (WCAG 1.4.1) : la puce active porte une valeur."
        )
        XCTAssertTrue(
            chip.contains(".accessibilityAddTraits(isActive ? .isSelected : [])"),
            "Le trait `.isSelected` est la seconde moitié de l'annonce d'état — "
            + "c'est lui que le rotor et les gestes de VoiceOver lisent."
        )
    }
}
