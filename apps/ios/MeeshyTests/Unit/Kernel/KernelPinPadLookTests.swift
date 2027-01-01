import SwiftUI
import XCTest
import MeeshyUI
@testable import Meeshy

/// **Le pavé du Kernel est vivant** (#23088) : les points grossissent en se remplissant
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

    // MARK: - La touche suit la place que la surface lui donne (#25157)

    /// Plein écran d'iPhone : de grandes touches, sous le plafond du pavé.
    func test_keySide_fullScreen_isLarge_butCapped() {
        let side = KernelPinPadLook.keySide(in: CGSize(width: 440, height: 860))
        XCTAssertEqual(side, KernelPinPadLook.largestKey)
        XCTAssertGreaterThan(side, 72)
    }

    /// La petite zone du panneau d'ajout : la touche rapetisse, jamais sous la cible de 44 pt.
    func test_keySide_compactPanel_shrinks_toTheTapTarget() {
        let side = KernelPinPadLook.keySide(in: CGSize(width: 390, height: 300))
        XCTAssertEqual(side, KernelPinPadLook.smallestKey)
        XCTAssertEqual(KernelPinPadLook.smallestKey, 44)
    }

    /// Entre les deux, la hauteur décide : plus de place, plus grande touche.
    func test_keySide_grows_withTheHeightItIsGiven() {
        let half = KernelPinPadLook.keySide(in: CGSize(width: 390, height: 520))
        XCTAssertEqual(half, (520 - 236) / 4.6, accuracy: 0.01, "un hôte qui ne mesure rien garde la réserve d'avant")
        XCTAssertEqual(KernelPinPadLook.keySide(in: CGSize(width: 390, height: 520), chrome: 300), (520 - 300) / 4.6, accuracy: 0.01)
        let more = KernelPinPadLook.keySide(in: CGSize(width: 390, height: 600))
        XCTAssertGreaterThan(half, KernelPinPadLook.smallestKey)
        XCTAssertGreaterThan(more, half)
    }

    /// Une fenêtre étroite (Split View) borne la touche par sa largeur : trois touches tiennent toujours.
    func test_keySide_narrowWindow_isBoundByItsWidth() {
        let width: CGFloat = 280
        let side = KernelPinPadLook.keySide(in: CGSize(width: width, height: 900))
        let row = side * 3 + KernelPinPadLook.columnSpacing(side: side) * 2 + KernelPinPadLook.horizontalInset * 2
        XCTAssertLessThanOrEqual(row, width + 0.5)
    }

    /// Le chiffre grandit avec sa touche.
    func test_digitSize_followsTheKey() {
        XCTAssertGreaterThan(KernelPinPadLook.digitSize(side: KernelPinPadLook.largestKey),
                             KernelPinPadLook.digitSize(side: KernelPinPadLook.smallestKey))
    }

    // MARK: - #26929 : un chiffre compte dès que le doigt se pose

    /// #26950 — la pose compte ; ni un tremblement ni le relâché n'écrivent.
    @MainActor
    func test_touch_countsOnce_whateverTheFingerDoesNext() {
        let key = KernelKeyTouchRecognizer()
        var count = 0
        key.onKey = { count += 1 }
        key.down(at: CGPoint(x: 20, y: 30))
        key.move(to: CGPoint(x: 24, y: 28))
        key.lift()
        XCTAssertEqual(count, 1)
    }

    /// Deux coups très rapprochés sur la même touche : deux chiffres, même si le relâché du premier ne s'est pas dit.
    @MainActor
    func test_twoQuickTouchesOnTheSameKey_countTwice() {
        let key = KernelKeyTouchRecognizer(), point = CGPoint(x: 20, y: 30)
        var count = 0
        key.onKey = { count += 1 }
        key.down(at: point)
        key.down(at: point)
        XCTAssertEqual(count, 2)
    }

    /// Une frappe rapide : le doigt suivant se pose avant que le précédent se lève. Les six chiffres arrivent, dans l'ordre.
    @MainActor
    func test_overlappingFingers_loseNoDigit() {
        var entry = KernelPinEntry()
        var submitted: String?
        var previous: KernelKeyTouchRecognizer?
        for digit in "284917" {
            let key = KernelKeyTouchRecognizer()
            key.onKey = { submitted = entry.tap(String(digit), minimumLength: 6) }
            key.down(at: .zero)
            previous?.lift()
            previous = key
        }
        XCTAssertEqual(submitted, "284917")
    }

    /// Un pavé devient défilant APRÈS sa première mesure. Une touche qui change alors de structure, dans un groupe de verre,
    /// arrête l'app sous iOS 26.1 : `KernelKeepListTests` y plantait. Sous une autre version, rien ne le montre : ceci le dit.
    func test_keyTouches_keepOneStructure_whetherThePadScrollsOrNot() throws {
        let pad = try AppSourceGuard.unit("Meeshy/Features/Kernel/KernelPinPad.swift")
        let start = try XCTUnwrap(pad.range(of: "struct KernelKeyTouches: ViewModifier"))
        let end = try XCTUnwrap(pad.range(of: "struct KernelClearAllAction", range: start.upperBound..<pad.endIndex))
        let touches = String(pad[start.upperBound..<end.lowerBound])
        XCTAssertFalse(touches.contains("if countsOnTouchDown"))
        XCTAssertFalse(touches.contains("if !countsOnTouchDown"))
    }

    /// Gardée enfoncée, la touche agit une fois ; levée ou quittée avant, elle n'agit pas.
    @MainActor
    func test_hold_actsOnlyWhenTheFingerStays() async {
        let kept = KernelKeyTouchRecognizer(), lifted = KernelKeyTouchRecognizer(), left = KernelKeyTouchRecognizer()
        var held: [String] = []
        kept.onHold = { held.append("gardée") }
        lifted.onHold = { held.append("levée") }
        left.onHold = { held.append("quittée") }
        [kept, lifted, left].forEach { $0.down(at: .zero) }
        let waits = [kept, lifted, left].compactMap(\.hold)
        lifted.lift()
        left.move(to: CGPoint(x: 0, y: 90))
        for wait in waits { await wait.value }
        XCTAssertEqual(held, ["gardée"])
    }

    /// Dans un pavé qui défile, le chiffre attend le relâché ; un doigt qui a fait défiler, ou un toucher annulé, n'écrit rien.
    @MainActor
    func test_scrollingPad_countsTheLiftedFinger_neverTheSlide() {
        let key = KernelKeyTouchRecognizer()
        var count = 0
        key.onKey = { count += 1 }
        key.countsOnTouchDown = false
        key.down(at: .zero)
        XCTAssertEqual(count, 0)
        key.move(to: CGPoint(x: 3, y: 4))
        key.release()
        XCTAssertEqual(count, 1)
        key.down(at: .zero)
        key.move(to: CGPoint(x: 0, y: 30))
        key.move(to: .zero)
        key.release()
        XCTAssertEqual(count, 1)
        key.down(at: .zero)
        key.lift()
        XCTAssertEqual(count, 1)
    }

    /// ⌫ gardée enfoncée dans un pavé qui défile efface tout, et le relâché n'ajoute rien.
    @MainActor
    func test_scrollingPad_afterTheHold_theLiftWritesNothing() async {
        let key = KernelKeyTouchRecognizer()
        var heard: [String] = []
        key.onKey = { heard.append("touche") }
        key.onHold = { heard.append("tenue") }
        key.countsOnTouchDown = false
        key.down(at: .zero)
        await key.hold?.value
        key.release()
        XCTAssertEqual(heard, ["tenue"])
    }

    /// Un doigt qui tremble garde ⌫ enfoncée ; un doigt parti ailleurs ne demande plus rien.
    func test_hold_survivesATremble_notASlide() {
        XCTAssertFalse(KernelPinPadLook.leavesKey(CGSize(width: 6, height: -8)))
        XCTAssertTrue(KernelPinPadLook.leavesKey(CGSize(width: 0, height: 60)))
    }

    /// Un toucher de ⌫ n'enlève que le dernier chiffre.
    func test_delete_removesOnlyTheLastDigit() {
        var entry = KernelPinEntry()
        for key in ["2", "8", "4", "⌫"] { _ = entry.tap(key, minimumLength: 6) }
        XCTAssertEqual(entry.code, "28")
    }

    /// Un défilement retient les touchers : il ne reste allumé que si le pavé déborde.
    func test_scrolls_onlyWhenThePadOverflows() {
        XCTAssertFalse(KernelPinPadLook.scrolls(content: nil, viewport: nil))
        XCTAssertFalse(KernelPinPadLook.scrolls(content: 600, viewport: 600.2))
        XCTAssertTrue(KernelPinPadLook.scrolls(content: 440, viewport: 300))
    }

    /// Sur le vrai pavé : six touches sans pause partent en un seul code, et chacune vibre une fois.
    @MainActor
    func test_sixKeysWithoutAPause_sendTheWholeCode_andEachKeyIsFelt() async throws {
        let sent = Sent()
        let screen = RenderedScreen(KernelPinPad(title: "Pave", kind: .digits) { code, _ in sent.codes.append(code) }
            .environment(\.scenePhase, .active)
            .environment(\.kernelKeyHaptic) { sent.felt += 1 })
        defer { screen.dismount() }
        for key in "284917" { XCTAssertTrue(screen.activate(labeled: String(key))) }
        for _ in 0..<250 where sent.codes.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(sent.codes, ["284917"])
        XCTAssertEqual(sent.felt, 6)
    }

    @MainActor
    private final class Sent {
        nonisolated deinit {}
        var codes: [String] = []
        var felt = 0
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

    /// Le battement ne prend rien à la seconde que dure une frappe rapide.
    func test_lastDotBeat_isShort() {
        XCTAssertGreaterThan(KernelPinPadLook.lastDotBeat, .zero)
        XCTAssertLessThanOrEqual(KernelPinPadLook.lastDotBeat, .milliseconds(100))
    }
}
