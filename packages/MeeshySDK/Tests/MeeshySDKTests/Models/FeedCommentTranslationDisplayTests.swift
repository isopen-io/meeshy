import XCTest
@testable import MeeshySDK

/// Un commentaire montré dans une version : le reste de la ligne ne bouge pas.
final class FeedCommentTranslationDisplayTests: XCTestCase {

    private let comment = FeedComment(id: "c1", author: "bob", content: "Salut", originalLanguage: "fr")

    func test_showing_aVersion_isWhatTheRowReads() {
        XCTAssertEqual(comment.showing("Hi").displayContent, "Hi")
        XCTAssertEqual(comment.showing("Hi").content, "Salut")
    }

    func test_showing_nothing_givesTheOriginalBack() {
        XCTAssertEqual(comment.showing("Hi").showing(nil).displayContent, "Salut")
    }
}
