import XCTest
import UIKit
import Combine
@testable import Meeshy

/// **Le clavier d'emojis fait paraître Envoyer** (#24546, A5, C2) : la barre le sait parce que
/// l'observateur de clavier relit la langue du mode de saisie du CHAMP qui a le focus, à chaque
/// changement de mode et à chaque trame du clavier. La notification de changement de mode
/// n'apporte pas le mode lui-même (son `object` est nul), et un clavier qui s'ouvre directement
/// sur les emojis n'en émet aucune.
@MainActor
final class ComposerEmojiKeyboardDetectionTests: XCTestCase {

    private final class InputLanguage {
        var value: String?
        init(_ value: String?) { self.value = value }
    }

    private func makeSUT(_ language: String?) -> (sut: KeyboardObserver, language: InputLanguage) {
        let language = InputLanguage(language)
        let sut = KeyboardObserver(windowHeight: { 874 }, inputLanguage: { language.value })
        return (sut, language)
    }

    private func drainMain() {
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }

    private func postInputModeChange() {
        NotificationCenter.default.post(name: UITextInputMode.currentInputModeDidChangeNotification, object: nil)
        drainMain()
    }

    private func awaitEmojiKeyboard(_ sut: KeyboardObserver, _ expected: Bool, after post: () -> Void) {
        let reached = expectation(description: "isEmojiKeyboard == \(expected)")
        let watch = sut.$isEmojiKeyboard.first { $0 == expected }.sink { _ in reached.fulfill() }
        post()
        wait(for: [reached], timeout: 2)
        watch.cancel()
    }

    private func postKeyboardFrame(height: CGFloat) {
        NotificationCenter.default.post(
            name: UIResponder.keyboardWillChangeFrameNotification,
            object: nil,
            userInfo: [
                UIResponder.keyboardFrameEndUserInfoKey: CGRect(x: 0, y: 874 - height, width: 402, height: height),
                UIResponder.keyboardAnimationDurationUserInfoKey: 0.25
            ]
        )
        drainMain()
    }

    // MARK: - La langue retenue

    func test_resolvedInputLanguage_focusedFieldKnown_winsOverAnnouncedMode() {
        XCTAssertEqual(KeyboardObserver.resolvedInputLanguage(focused: "emoji", announced: "fr-FR"), "emoji")
        XCTAssertEqual(KeyboardObserver.resolvedInputLanguage(focused: "fr-FR", announced: "emoji"), "fr-FR")
    }

    func test_resolvedInputLanguage_focusedFieldUnknown_fallsBackToAnnouncedMode() {
        XCTAssertEqual(KeyboardObserver.resolvedInputLanguage(focused: nil, announced: "emoji"), "emoji")
        XCTAssertNil(KeyboardObserver.resolvedInputLanguage(focused: nil, announced: nil))
    }

    func test_isEmoji_emojiPrimaryLanguage_isTheEmojiKeyboard() {
        XCTAssertTrue(KeyboardObserver.isEmoji(primaryLanguage: "emoji"))
        XCTAssertFalse(KeyboardObserver.isEmoji(primaryLanguage: "fr-FR"))
        XCTAssertFalse(KeyboardObserver.isEmoji(primaryLanguage: nil))
    }

    // MARK: - Le globe : changement de mode sans objet

    func test_inputModeChange_focusedFieldSwitchesToEmoji_showsEmojiKeyboard() {
        let (sut, language) = makeSUT("fr-FR")
        language.value = "emoji"
        awaitEmojiKeyboard(sut, true) { postInputModeChange() }
        XCTAssertTrue(sut.isEmojiKeyboard)
    }

    func test_inputModeChange_focusedFieldSwitchesBackToLetters_hidesEmojiKeyboard() {
        let (sut, language) = makeSUT("emoji")
        awaitEmojiKeyboard(sut, true) { postInputModeChange() }
        language.value = "fr-FR"
        awaitEmojiKeyboard(sut, false) { postInputModeChange() }
        XCTAssertFalse(sut.isEmojiKeyboard)
    }

    // MARK: - Le clavier qui s'ouvre déjà sur les emojis

    func test_keyboardFrameChange_keyboardOpensOnEmoji_showsEmojiKeyboard() {
        let (sut, _) = makeSUT("emoji")
        awaitEmojiKeyboard(sut, true) { postKeyboardFrame(height: 336) }
        XCTAssertTrue(sut.isEmojiKeyboard)
    }

    func test_keyboardFrameChange_keyboardOpensOnLetters_keepsLettersKeyboard() {
        let (sut, _) = makeSUT("fr-FR")
        postKeyboardFrame(height: 336)
        XCTAssertFalse(sut.isEmojiKeyboard)
    }

    // MARK: - De bout en bout : Envoyer paraît à droite

    func test_sendVisibility_emojiKeyboardDetected_keepsSendOnTheRight() {
        let (sut, _) = makeSUT("emoji")
        awaitEmojiKeyboard(sut, true) { postKeyboardFrame(height: 336) }
        let shown = ComposerSendVisibility.visible(
            [.send], softwareKeyboardShown: ComposerSendVisibility.softwareKeyboardShown(keyboardHeight: sut.height),
            emojiKeyboard: sut.isEmojiKeyboard)
        XCTAssertEqual(shown, [.send])
    }

    func test_idleObserver_inputModeChange_staysSilent() {
        let sut = KeyboardObserver(listens: false, inputLanguage: { "emoji" })
        postInputModeChange()
        XCTAssertFalse(sut.isEmojiKeyboard)
    }
}
