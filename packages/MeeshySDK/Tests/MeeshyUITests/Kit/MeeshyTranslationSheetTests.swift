import Foundation
import Testing
import MeeshySDK
@testable import MeeshyUI

/// K58 — la feuille de traduction (#26313). Les rangées se prouvent sur la loi
/// (`TranslationLawVectorTests`) ; ici, la recherche et les phrases.
@Suite("MeeshyTranslationSheet")
struct MeeshyTranslationSheetTests {
    @MainActor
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
        let refusals = TranslationEngineDecision.Refusal.allCases.map { words.refusal($0) }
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
}
