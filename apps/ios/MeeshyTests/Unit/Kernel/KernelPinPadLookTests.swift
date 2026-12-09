import SwiftUI
import XCTest
import MeeshyUI
@testable import Meeshy

/// **Le pavé du Kernel est vivant** (#23088) : les touches rebondissent, les points grossissent en se remplissant
/// et prennent la couleur de l'hôte — l'accent de la conversation dans le fil, celui du post ou de la scène dans
/// le compositeur, la marque Meeshy à défaut. Sous « Réduire les animations », aucun ressort.
final class KernelPinPadLookTests: XCTestCase {

    // MARK: - La couleur de l'hôte

    func test_accent_insideAHost_isTheHostAccent() {
        let conversation = Color(hex: "E11D48")
        XCTAssertEqual(KernelPinPadLook.accent(host: conversation), conversation)
    }

    /// Hors du panneau (les réglages), la marque Meeshy.
    func test_accent_withoutHost_isTheMeeshyBrand() {
        XCTAssertEqual(KernelPinPadLook.accent(host: nil), MeeshyColors.brandPrimary)
    }

    // MARK: - Les touches rebondissent

    func test_keyScale_pressed_shrinks_thenSpringsBack() {
        XCTAssertLessThan(KernelPinPadLook.keyScale(pressed: true, reduceMotion: false), 1)
        XCTAssertEqual(KernelPinPadLook.keyScale(pressed: false, reduceMotion: false), 1)
    }

    func test_keyScale_reduceMotion_neverMoves() {
        XCTAssertEqual(KernelPinPadLook.keyScale(pressed: true, reduceMotion: true), 1)
    }

    // MARK: - Les points grossissent au remplissage

    func test_dotScale_filledDot_isLargerThanAnEmptyOne() {
        XCTAssertGreaterThan(KernelPinPadLook.dotScale(filled: true), KernelPinPadLook.dotScale(filled: false))
        XCTAssertEqual(KernelPinPadLook.dotScale(filled: false), 1)
    }

    /// Le point se remplit sous un ressort ; réduit, le changement d'état reste, le ressort part.
    func test_motion_isASpring_reducedIsNot() {
        XCTAssertEqual(KernelPinPadLook.motion(reduceMotion: false), MeeshyMotion.animation(.morph, reduce: false))
        XCTAssertEqual(KernelPinPadLook.motion(reduceMotion: true), MeeshyMotion.animation(.morph, reduce: true))
        XCTAssertNotEqual(KernelPinPadLook.motion(reduceMotion: true), KernelPinPadLook.motion(reduceMotion: false))
    }
}
