import XCTest
@testable import MeeshySDK

/// #26651 — ce qu'une fenêtre de messages demande : tout ce que la personne lit, et la langue de l'interface.
final class ReaderPrismRequestedTests: XCTestCase {

    func test_requested_keepsThePrismOrder_andAppendsTheInterfaceLanguage() {
        XCTAssertEqual(ReaderPrism.requested(readerLanguages: ["de", "fr"], interfaceLanguage: "en"), ["de", "fr", "en"])
    }

    func test_requested_namesALanguageOnce_whateverItsSpelling() {
        XCTAssertEqual(ReaderPrism.requested(readerLanguages: ["fr", "pt-BR"], interfaceLanguage: "fr_FR"), ["fr", "pt"])
    }

    func test_requested_withoutAPublishedInterface_targetsTheSameLanguageAsTheGesture() {
        XCTAssertEqual(ReaderPrism.requested(readerLanguages: ["es"], interfaceLanguage: nil), ["es", "fr"])
    }
}
