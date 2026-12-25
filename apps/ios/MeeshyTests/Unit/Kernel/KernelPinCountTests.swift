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
}
