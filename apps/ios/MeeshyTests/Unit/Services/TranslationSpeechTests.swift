import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// Après un geste du lecteur, VoiceOver dit UNE fois ce qu'il en advient (#26430).
@MainActor
final class TranslationSpeechTests: XCTestCase {

    private let locale = Locale(identifier: "fr")

    @MainActor
    private final class Stage {
        nonisolated deinit {}
        var state: TranslationSpeech.State?
        var isOnScreen = true
        var said: [String] = []
        lazy var speech = TranslationSpeech(locale: { Locale(identifier: "fr") }, say: { [weak self] in self?.said.append($0) })

        func becomes(_ action: TranslationAction, displayed: String? = nil) {
            state = .init(action: action, displayed: displayed)
            speech.follow(isOnScreen: { [isOnScreen] _ in isOnScreen }, state: { [state] _ in state })
        }

        func ask(_ language: String?) {
            speech.ask(language, of: ["m1"])
        }
    }

    private func into(_ state: TranslationAction.State, stage: TranslationRequest.Stage.Kind? = nil, progress: Double? = nil) -> TranslationAction {
        .translate(language: "fr", state: state, stage: stage, progress: progress)
    }

    func test_aVersionAlreadyThere_thenTheOriginal() {
        let stage = Stage()
        stage.ask("fr")
        stage.becomes(.showOriginal, displayed: "fr")
        stage.ask(nil)
        stage.becomes(into(.ready))

        XCTAssertEqual(stage.said, [TranslationOutcome.shown(in: "fr", locale: locale),
                                    MeeshyTranslationMarkWords.toggleValue(mode: .original, locale: locale)])
        XCTAssertTrue(stage.said[0].contains("français"), stage.said[0])
    }

    func test_aRequest_saysItRuns_thenItsResult_andNothingOfItsProgress() {
        let stage = Stage()
        stage.ask("fr")
        stage.becomes(into(.request))
        stage.becomes(into(.pending))
        stage.becomes(into(.pending, stage: .text, progress: 0.3))
        stage.becomes(into(.pending, stage: .voice, progress: 0.8))
        stage.becomes(into(.request))
        stage.becomes(.showOriginal, displayed: "fr")
        stage.becomes(.showOriginal, displayed: "fr")

        XCTAssertEqual(stage.said, [MeeshyTranslationMarkWords.pending(locale: locale), TranslationOutcome.shown(in: "fr", locale: locale)])
    }

    func test_theNetworkThatComesAndGoes_isSaidOnce() {
        let stage = Stage()
        stage.ask("fr")
        stage.becomes(into(.waiting))
        stage.becomes(into(.pending))
        stage.becomes(into(.waiting))
        stage.becomes(into(.failed))

        XCTAssertEqual(stage.said, [MeeshyTranslationMarkWords.waiting(locale: locale), MeeshyTranslationMarkWords.retry(locale: locale)])
    }

    func test_anUnavailableLanguage_isNamed_andEndsTheGesture() {
        let stage = Stage()
        stage.ask("fr")
        stage.becomes(into(.unavailable))
        stage.becomes(.showOriginal, displayed: "fr")

        XCTAssertEqual(stage.said, [MeeshyTranslationMarkWords.unavailable(in: "fr", locale: locale)])
    }

    func test_whatTheReaderDidNotAsk_isSilent() {
        let stage = Stage()
        stage.becomes(into(.pending))
        stage.becomes(.showOriginal, displayed: "fr")
        XCTAssertEqual(stage.said, [])
    }

    /// Un réglage automatique montre le français pendant que l'espagnol demandé se cherche : ce n'est pas le résultat.
    func test_anotherLanguageOnScreen_isNotTheOneAskedFor() {
        let stage = Stage()
        stage.ask("es")
        stage.becomes(.showOriginal, displayed: "fr")
        XCTAssertEqual(stage.said, [])
        stage.becomes(.showOriginal, displayed: "es")
        XCTAssertEqual(stage.said, [TranslationOutcome.shown(in: "es", locale: locale)])
    }

    /// Le contenu a quitté l'écran : la pilule le dira, une seule fois.
    func test_aContentOffScreen_isLeftToThePill() {
        let stage = Stage()
        stage.ask("fr")
        stage.becomes(into(.pending))
        stage.isOnScreen = false
        stage.becomes(.showOriginal, displayed: "fr")
        stage.isOnScreen = true
        stage.becomes(.showOriginal, displayed: "fr")

        XCTAssertEqual(stage.said, [MeeshyTranslationMarkWords.pending(locale: locale)])
    }

    func test_leavingTheContent_forgetsTheGesture() {
        let stage = Stage()
        stage.ask("fr")
        stage.speech.forget()
        stage.becomes(.showOriginal, displayed: "fr")
        XCTAssertEqual(stage.said, [])
    }

    func test_shown_existsInEveryLanguageOfTheCatalog() {
        let words = Set(["ar", "de", "en", "es", "fr", "it", "pt-BR"].map { TranslationOutcome.shown(in: "ja", locale: Locale(identifier: $0)) })
        XCTAssertFalse(words.contains { $0.isEmpty })
    }
}
