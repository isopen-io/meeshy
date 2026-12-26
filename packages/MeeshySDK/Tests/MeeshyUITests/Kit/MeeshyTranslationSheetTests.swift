import Foundation
import Testing
import MeeshySDK
@testable import MeeshyUI

/// K58 — la feuille de traduction (#26313). Les rangées se prouvent sur la loi
/// (`TranslationLawVectorTests`) ; ici, la recherche et les phrases.
@Suite("MeeshyTranslationSheet")
struct MeeshyTranslationSheetTests {
    private static func words(_ language: String = "fr") throws -> MeeshyTranslationSheetWords {
        MeeshyTranslationSheetWords(locale: Locale(identifier: language), bundle: try KitAtomVectors.lproj(language, bundle: .module))
    }

    private static func row(_ language: String) -> TranslationSheetLaw.Row { .init(language: language, state: .offered) }

    @Test("la recherche ignore la casse, les accents et les espaces, et accepte le code")
    func search_ignoresCaseAndAccents() {
        for needle in ["", "  ", "FRANCAIS", "çais", "fr", " Fran "] {
            #expect(MeeshyTranslationSheetMetrics.matches(Self.row("fr"), search: needle, name: "Français"), "\(needle)")
        }
        #expect(!MeeshyTranslationSheetMetrics.matches(Self.row("fr"), search: "klingon", name: "Français"))
    }

    @Test("un nom de langue ouvre la rangée par une capitale, et un code vide est l'original")
    @MainActor
    func languageName_isCapitalised() throws {
        let french = try Self.words()
        #expect(french.languageName("es") == "Espagnol")
        #expect(french.languageName("") == french.original)
    }

    @Test("chaque échec, refus, étape et moteur a sa phrase, distincte, dans les sept langues",
          arguments: ["fr", "en", "es", "de", "it", "pt-BR", "ar"])
    @MainActor
    func everyCase_hasItsOwnWords(language: String) throws {
        let words = try Self.words(language)
        let refusals = TranslationEngineDecision.Refusal.allCases.map(words.refusal)
        #expect(Set(refusals).count == refusals.count)
        let stages = TranslationRequest.Stage.Kind.allCases.map { words.stage($0) }
        #expect(Set(stages).count == stages.count)
        let final = TranslationRequest.Failure.allCases.filter(\.isFinal).map { words.failure($0) }
        #expect(Set(final).count == final.count)
        #expect(words.privacy(.onDevice) != words.privacy(.meeshyServer))
    }

    @Test("un geste nomme la langue qu'il demande")
    @MainActor
    func gestures_nameTheLanguage() throws {
        let french = try Self.words()
        #expect(french.translate(into: "Espagnol").contains("Espagnol"))
        #expect(french.retry(in: "Espagnol").contains("Espagnol"))
        #expect(!french.retry(in: "Espagnol").contains("%@"))
    }

    // MARK: - La rangée de réglage (#26428)

    private static func law(setting: TranslationSheetLaw.SettingContext?) -> TranslationSheetLaw {
        TranslationSheetLaw(.init(
            originalLanguage: "en", displayedLanguage: nil, availableLanguages: [], requests: [], interfaceLanguage: "fr",
            profileLanguages: ["fr"], supportedLanguages: ["fr"], engine: .meeshy, setting: setting
        ))
    }

    @Test("la rangée dit la conversation, ou la langue du réglage du compte")
    @MainActor
    func setting_saysWhatItRules() throws {
        let french = try Self.words()
        #expect(french.setting(.conversation(isOn: false, writes: "translated")) == "Toujours traduire cette conversation")
        #expect(french.setting(.account(isOn: true, language: "fr", writes: "original")) == "Traduire automatiquement en français")
    }

    @Test("la rangée a sa phrase dans les sept langues, sans trou", arguments: ["fr", "en", "es", "de", "it", "pt-BR", "ar"])
    @MainActor
    func setting_isTranslated(language: String) throws {
        let words = try Self.words(language)
        let conversation = words.setting(.conversation(isOn: false, writes: "translated"))
        let account = words.setting(.account(isOn: false, language: language, writes: "translated"))
        #expect(!conversation.isEmpty && conversation != account)
        #expect(!account.contains("%@"))
        let french = try Self.words().setting(.conversation(isOn: false, writes: "translated"))
        #expect((conversation == french) == (language == "fr"))
    }

    @Test("sans hôte pour l'écrire, ou sans rangée à montrer, rien ne paraît")
    @MainActor
    func setting_needsAHostToWriteIt() {
        let ruled = Self.law(setting: .account(accountDisplay: .unset, hasAccount: true))
        let silent = MeeshyTranslationSheetActions(display: { _ in }, request: { _ in })
        let writing = MeeshyTranslationSheetActions(display: { _ in }, request: { _ in }, changeSetting: { _ in })
        #expect(silent.shownSetting(of: ruled) == nil)
        #expect(writing.shownSetting(of: Self.law(setting: nil)) == nil)
        #expect(writing.shownSetting(of: ruled) == .account(isOn: false, language: "fr", writes: "translated"))
    }
}
