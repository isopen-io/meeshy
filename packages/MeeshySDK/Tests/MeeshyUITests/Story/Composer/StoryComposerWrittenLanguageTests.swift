import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #26317 — à la publication, l'auteur confirme la langue de ce qu'il a écrit : les textes posés la suivent.
@MainActor
final class StoryComposerWrittenLanguageTests: XCTestCase {

    private func composer() -> StoryComposerViewModel {
        let vm = StoryComposerViewModel()
        vm.declaredContentLanguage = "fr"
        var effects = StoryEffects()
        effects.textObjects = [StoryTextObject(id: "a", text: "See you tomorrow", sourceLanguage: "fr"),
                               StoryTextObject(id: "b", text: "Hasta luego", sourceLanguage: "es")]
        vm.currentEffects = effects
        vm.applyContentText("My day")
        return vm
    }

    func test_writtenTexts_readsTheDeclaredLanguageOnly() {
        XCTAssertEqual(StoryWrittenLanguage.texts(of: composer().slides, in: "fr"), ["My day", "See you tomorrow"])
    }

    func test_respeak_movesTheTextsOfTheOldLanguage() {
        let vm = composer()
        vm.respeak(from: "fr", to: "en")

        XCTAssertEqual(vm.declaredContentLanguage, "en")
        XCTAssertEqual(vm.currentEffects.textObjects.map(\.sourceLanguage), ["en", "es"])
    }
}
