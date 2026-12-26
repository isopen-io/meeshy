import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// Ce que la marque dit d'une action de la loi, et ce que fait un toucher (#26426) : une demande qui court ou qui attend
/// ne repart pas, un échec se redemande, une langue indisponible ouvre la feuille.
@MainActor
final class TranslationActionMarkStatusTests: XCTestCase {

    private let locale = Locale(identifier: "fr")

    private func reading(
        _ state: TranslationAction.State, stage: TranslationRequest.Stage.Kind? = nil, progress: Double? = nil
    ) throws -> TranslationMarkReading {
        try XCTUnwrap(TranslationMarkReading(.translate(language: "fr", state: state, stage: stage, progress: progress), locale: locale))
    }

    func test_nothingToOffer_readsAsNoMark() {
        XCTAssertNil(TranslationMarkReading(.none, locale: locale))
    }

    func test_oneGestureAway_saysTheLanguage_andATapShowsIt() throws {
        for state in [TranslationAction.State.ready, .request] {
            let mark = try reading(state)
            XCTAssertEqual(mark.status, .ready)
            XCTAssertEqual(mark.verb, MeeshyTranslationMarkWords.see(in: "fr", locale: locale))
            XCTAssertEqual(mark.tap, .show("fr"))
        }
    }

    func test_pending_saysItsStage_carriesItsProgress_andIgnoresTheTap() throws {
        let plain = try reading(.pending)
        XCTAssertEqual(plain.status, .pending(progress: nil))
        XCTAssertEqual(plain.verb, MeeshyTranslationMarkWords.pending(locale: locale))
        XCTAssertEqual(plain.tap, .nothing)

        XCTAssertEqual(try reading(.pending, stage: .text).verb, MeeshyTranslationMarkWords.pending(locale: locale))
        XCTAssertEqual(try reading(.pending, stage: .transcription).verb, MeeshyTranslationMarkWords.transcribing(locale: locale))
        let voice = try reading(.pending, stage: .voice, progress: 0.4)
        XCTAssertEqual(voice.verb, MeeshyTranslationMarkWords.voicing(locale: locale))
        XCTAssertEqual(voice.status, .pending(progress: 0.4))
    }

    func test_waiting_saysTheNetwork_andIgnoresTheTap() throws {
        let mark = try reading(.waiting)
        XCTAssertEqual(mark.status, .waiting)
        XCTAssertEqual(mark.verb, MeeshyTranslationMarkWords.waiting(locale: locale))
        XCTAssertEqual(mark.tap, .nothing)
    }

    func test_failed_saysRetry_andATapAsksAgain() throws {
        let mark = try reading(.failed)
        XCTAssertEqual(mark.status, .failed)
        XCTAssertEqual(mark.verb, MeeshyTranslationMarkWords.retry(locale: locale))
        XCTAssertEqual(mark.tap, .show("fr"), "le chemin d'une première demande")
    }

    func test_unavailable_namesTheLanguage_andATapOpensTheSheet() throws {
        let mark = try reading(.unavailable)
        XCTAssertEqual(mark.status, .unavailable)
        XCTAssertEqual(mark.verb, MeeshyTranslationMarkWords.unavailable(in: "fr", locale: locale))
        XCTAssertEqual(mark.tap, .explore)
    }

    func test_translated_offersTheOriginal() throws {
        let mark = try XCTUnwrap(TranslationMarkReading(.showOriginal, locale: locale))
        XCTAssertEqual(mark.status, .ready)
        XCTAssertFalse(mark.isShowingOriginal)
        XCTAssertEqual(mark.tap, .show(nil))
    }

    func test_theHost_actsOnTheTap() {
        var shown: [String?] = []
        var explored = 0
        func host(_ action: TranslationAction) -> TranslationActionMark {
            TranslationActionMark(action: action, onToggle: { shown.append($0) }, onExplore: { explored += 1 })
        }
        host(.translate(language: "fr", state: .waiting)).act(on: .nothing)
        XCTAssertTrue(shown.isEmpty)
        XCTAssertEqual(explored, 0)

        host(.translate(language: "fr", state: .unavailable)).act(on: .explore)
        XCTAssertTrue(shown.isEmpty)
        XCTAssertEqual(explored, 1)

        host(.translate(language: "fr", state: .failed)).act(on: .show("fr"))
        XCTAssertEqual(shown, ["fr"])
        XCTAssertEqual(explored, 1)
    }

    /// Sur une bulle à soi ou un média, ni l'encre du texte ni le rouge d'un échec ne se lisent : l'hôte remet la sienne,
    /// entière.
    func test_hostsOnAColorOrAMedia_handTheirOwnInkForTheStates() throws {
        for path in ["Main/Views/Bubble/BubbleFooter.swift", "Main/Views/ConversationMediaGalleryView+SceneCaption.swift",
                     "Main/Views/ReelPageChrome.swift", "Stories/Views/StoryViewerView+Translation.swift",
                     "Stories/Views/StoryCommentRowView.swift"] {
            let url = AppSourceGuard.appRoot.appendingPathComponent("Meeshy/Features/\(path)")
            let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
            XCTAssertTrue(code.contains("statusInk: "), path)
        }
    }
}
