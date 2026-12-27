import XCTest
import MeeshySDK
@testable import Meeshy

/// « Traduire automatiquement en français » et le choix de chaque conversation (#26315).
@MainActor
final class AutoTranslationSettingTests: XCTestCase {

    private func preferences(_ display: String?) -> ApplicationPreferences {
        var preferences = ApplicationPreferences()
        preferences.translationDisplay = display
        return preferences
    }

    func test_setting_isOffUntilThePersonTurnsItOn() {
        for display in [nil, "original", "inherit", "valeur-inconnue"] {
            XCTAssertFalse(AutoTranslationSetting(preferences: preferences(display), interfaceLanguage: "fr").isOn)
        }
        XCTAssertTrue(AutoTranslationSetting(preferences: preferences("translated"), interfaceLanguage: "fr").isOn)
    }

    func test_setting_namesTheInterfaceLanguage() {
        XCTAssertTrue(AutoTranslationSetting(preferences: preferences(nil), interfaceLanguage: "es").title.contains("español"))
    }

    func test_apply_writesTheChoiceAndItsLanguage() {
        var preferences = preferences(nil)
        AutoTranslationSetting.apply(true, language: "fr", to: &preferences)
        XCTAssertEqual(preferences.translationDisplay, "translated")
        XCTAssertEqual(preferences.translationLanguage, "fr")
        AutoTranslationSetting.apply(false, language: "fr", to: &preferences)
        XCTAssertEqual(preferences.translationDisplay, "original")
    }

    /// La feuille de traduction écrit ce que sa loi a dit, par le même chemin que cet écran (#26428).
    func test_apply_servedChoice_isWrittenAsIs_withItsLanguage() {
        var preferences = preferences(nil)
        AutoTranslationSetting.apply(display: "original", language: "es", to: &preferences)
        XCTAssertEqual(preferences.translationDisplay, "original")
        XCTAssertEqual(preferences.translationLanguage, "es")
    }

    func test_conversationChoice_readsAnAbsentValueAsTheAccountAndAnUnknownOneAsTheOriginal() {
        XCTAssertEqual(ConversationTranslationChoice(served: nil), .inherit)
        XCTAssertEqual(ConversationTranslationChoice(served: "translated"), .translated)
        XCTAssertEqual(ConversationTranslationChoice(served: "autre"), .original)
    }
}
