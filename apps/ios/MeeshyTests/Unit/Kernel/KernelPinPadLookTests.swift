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
    // MARK: - #23671 : les points ondulent pendant la vérification

    func test_waves_onlyWhileTheHostWorks_neverUnderReducedMotion() {
        XCTAssertTrue(KernelPinPadLook.waves(isWorking: true, reduceMotion: false))
        XCTAssertFalse(KernelPinPadLook.waves(isWorking: false, reduceMotion: false))
        XCTAssertFalse(KernelPinPadLook.waves(isWorking: true, reduceMotion: true))
    }

    func test_waveScale_staysBetweenRestAndItsCrest() {
        for step in 0..<40 {
            let time = Double(step) * KernelPinPadLook.wavePeriod / 20
            for index in 0..<KernelPinEntry.pinLength {
                let scale = KernelPinPadLook.waveScale(index: index, at: time)
                XCTAssertGreaterThanOrEqual(scale, 1)
                XCTAssertLessThanOrEqual(scale, 1 + KernelPinPadLook.waveAmplitude + 0.0001)
            }
        }
    }

    /// Une onde, pas un battement d'ensemble : le premier point est au sommet quand le quatrième est au repos.
    func test_waveScale_theDotsCrestInTurn_leftToRight() {
        let crestOfTheFirst = KernelPinPadLook.wavePeriod / 4
        XCTAssertEqual(KernelPinPadLook.waveScale(index: 0, at: crestOfTheFirst), 1 + KernelPinPadLook.waveAmplitude, accuracy: 0.0001)
        XCTAssertLessThan(KernelPinPadLook.waveScale(index: 3, at: crestOfTheFirst), KernelPinPadLook.waveScale(index: 0, at: crestOfTheFirst))
    }

    // MARK: - #23671 : le dernier point se voit, puis le pavé tient le code

    func test_lastDigit_submitsTheCode_andItsSixDotsStayFilledWhileThePadHoldsIt() {
        var entry = KernelPinEntry()
        XCTAssertTrue("28491".compactMap { entry.tap(String($0), minimumLength: 6) }.isEmpty)
        XCTAssertEqual(entry.tap("7", minimumLength: 6), "284917")
        XCTAssertEqual(entry.filledCount(holding: true), 6, "le sixième point se remplit avant que le code parte")
        XCTAssertEqual(entry.filledCount(holding: false), 0, "rendu, le pavé repart vide")
    }

    func test_aRefusal_emptiesTheHeldDots() {
        var entry = KernelPinEntry()
        _ = "284917".compactMap { entry.tap(String($0), minimumLength: 6) }
        entry.clear()
        XCTAssertEqual(entry.filledCount(holding: true), 0)
    }

    func test_aNewDigit_forgetsTheCodeHeldBefore() {
        var entry = KernelPinEntry()
        _ = "284917".compactMap { entry.tap(String($0), minimumLength: 6) }
        XCTAssertNil(entry.tap("5", minimumLength: 6))
        XCTAssertEqual(entry.filledCount(holding: true), 1)
    }

    /// Le battement suffit à voir le point, sans retarder l'ouverture au point de la sentir.
    func test_lastDotBeat_isSeenWithoutSlowingTheUnlock() {
        XCTAssertGreaterThanOrEqual(KernelPinPadLook.lastDotBeat, .milliseconds(150))
        XCTAssertLessThanOrEqual(KernelPinPadLook.lastDotBeat, .milliseconds(300))
    }
}
