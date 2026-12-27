import MeeshySDK
import MeeshyUI
import XCTest
@testable import Meeshy

/// #26149 — VoiceOver dit le nombre de chiffres saisis dans la grammaire de chaque langue, l'arabe et ses six formes compris.
@MainActor
final class KernelPinCountTests: XCTestCase {

    private func spoken(_ code: String, _ count: Int) throws -> String {
        let path = try XCTUnwrap(Bundle.main.path(forResource: code, ofType: "lproj"), "\(code).lproj absent du bundle")
        return KernelPinPad.countLabel(count, bundle: try XCTUnwrap(Bundle(path: path)), locale: Locale(identifier: code))
    }

    func test_zeroOneAndTwoDigits_areSaidRight_inTheSevenLanguages() throws {
        let expected = [
            "fr": ["0 chiffre saisi", "1 chiffre saisi", "2 chiffres saisis"],
            "en": ["0 digits entered", "1 digit entered", "2 digits entered"],
            "de": ["0 Ziffern eingegeben", "1 Ziffer eingegeben", "2 Ziffern eingegeben"],
            "es": ["0 dígitos introducidos", "1 dígito introducido", "2 dígitos introducidos"],
            "it": ["0 cifre inserite", "1 cifra inserita", "2 cifre inserite"],
            "pt-BR": ["0 dígito digitado", "1 dígito digitado", "2 dígitos digitados"],
            "ar": ["لم يُدخَل أي رقم", "أُدخل رقم واحد", "أُدخل رقمان"],
        ]
        for (code, words) in expected {
            XCTAssertEqual(try (0...2).map { try spoken(code, $0) }, words, code)
        }
    }

    // MARK: - Les essais qui restent

    private func remaining(_ code: String, _ attempts: Int, destroys: Bool) throws -> String {
        let path = try XCTUnwrap(Bundle.main.path(forResource: code, ofType: "lproj"), "\(code).lproj absent du bundle")
        let info = KernelLockInfo(failures: 1, attemptsBeforeNextConsequence: attempts, nextConsequenceIsDestroy: destroys, nextPause: 3_600,
                                  nextFailureDestroys: false)
        return try XCTUnwrap(KernelUnlockView.remaining(info, bundle: try XCTUnwrap(Bundle(path: path)), locale: Locale(identifier: code)))
    }

    func test_oneTwoAndThreeAttempts_beforeAPause_areSaidRight_inTheSevenLanguages() throws {
        let expected = [
            "fr": ["Encore 1 essai avant", "Encore 2 essais avant", "Encore 3 essais avant"],
            "en": ["1 more attempt before", "2 more attempts before", "3 more attempts before"],
            "de": ["Noch 1 Versuch,", "Noch 2 Versuche,", "Noch 3 Versuche,"],
            "es": ["1 intento más antes", "2 intentos más antes", "3 intentos más antes"],
            "it": ["Ancora 1 tentativo prima", "Ancora 2 tentativi prima", "Ancora 3 tentativi prima"],
            "pt-BR": ["Mais 1 tentativa antes", "Mais 2 tentativas antes", "Mais 3 tentativas antes"],
            "ar": ["تبقّت محاولة واحدة قبل", "تبقّت محاولتان قبل", "تبقّت \(3.formatted(.number.locale(Locale(identifier: "ar")))) محاولات قبل"],
        ]
        for (code, words) in expected {
            for destroys in [false, true] {
                for (index, start) in words.enumerated() {
                    let line = try remaining(code, index + 1, destroys: destroys)
                    XCTAssertTrue(line.hasPrefix(start), "\(code) : \(line)")
                    XCTAssertFalse(line.contains("("), line)
                }
            }
        }
    }

    func test_attemptsBeforeAPause_sayHowLongItLasts() throws {
        let line = try remaining("fr", 2, destroys: false)
        XCTAssertEqual(line, "Encore 2 essais avant une pause de \(MediaFormat.duration(3_600, style: .approximate)).")
    }
}
