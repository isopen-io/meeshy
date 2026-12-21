import SwiftUI
import XCTest
@testable import Meeshy

/// **Envoyer ne paraît que sans clavier logiciel** (retour porteur, #23181) : clavier à l'écran, la
/// touche Retour envoie déjà ; clavier caché, panneau (+) ouvert ou clavier MATÉRIEL, le disque
/// Envoyer porte l'envoi dès qu'il y a quelque chose à envoyer.
final class ComposerSendVisibilityTests: XCTestCase {

    func test_shows_contentWithoutSoftwareKeyboard_showsSend() {
        XCTAssertTrue(ComposerSendVisibility.shows(hasContent: true, softwareKeyboardShown: false))
    }

    func test_shows_contentWithSoftwareKeyboard_hidesSend() {
        XCTAssertFalse(ComposerSendVisibility.shows(hasContent: true, softwareKeyboardShown: true))
    }

    func test_shows_nothingToSend_hidesSend() {
        XCTAssertFalse(ComposerSendVisibility.shows(hasContent: false, softwareKeyboardShown: false))
        XCTAssertFalse(ComposerSendVisibility.shows(hasContent: false, softwareKeyboardShown: true))
    }

    func test_softwareKeyboardShown_dockedKeyboard_isSoftware() {
        XCTAssertTrue(ComposerSendVisibility.softwareKeyboardShown(keyboardHeight: 336))
    }

    func test_softwareKeyboardShown_hiddenKeyboard_isNot() {
        XCTAssertFalse(ComposerSendVisibility.softwareKeyboardShown(keyboardHeight: 0))
    }

    func test_softwareKeyboardShown_hardwareShortcutBar_isNot() {
        XCTAssertFalse(ComposerSendVisibility.softwareKeyboardShown(keyboardHeight: 69))
    }

    func test_visible_softwareKeyboard_dropsSendOnly() {
        XCTAssertEqual(ComposerSendVisibility.visible([.send], softwareKeyboardShown: true, hasSticker: false), [])
        XCTAssertEqual(ComposerSendVisibility.visible([.saveEdit], softwareKeyboardShown: true), [.saveEdit])
        XCTAssertEqual(ComposerSendVisibility.visible([.sticker], softwareKeyboardShown: true), [.sticker])
    }

    func test_visible_noSoftwareKeyboard_keepsSend() {
        XCTAssertEqual(ComposerSendVisibility.visible([.send], softwareKeyboardShown: false), [.send])
    }

    /// Retour porteur : le sticker de droite ne part QUE pour laisser sa place à Envoyer. Clavier à
    /// l'écran, Envoyer ne paraît pas : le sticker reste.
    func test_visible_softwareKeyboardWithContent_keepsTheSticker() {
        XCTAssertEqual(ComposerSendVisibility.visible([.send], softwareKeyboardShown: true, hasSticker: true), [.sticker])
    }

    func test_visible_sendShown_replacesTheSticker() {
        XCTAssertEqual(ComposerSendVisibility.visible([.send], softwareKeyboardShown: false, hasSticker: true), [.send])
    }
}
