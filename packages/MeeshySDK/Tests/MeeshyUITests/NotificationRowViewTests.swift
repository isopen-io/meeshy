import XCTest
import MeeshySDK
@testable import MeeshyUI

/// Locks the ISO-8601 parsing behavior of `NotificationRowView.relativeTime`
/// after its two per-render `ISO8601DateFormatter()` allocations were replaced
/// by two memoized static formatters (perf). The two-attempt fallback
/// (fractional seconds, then whole seconds) must be preserved.
@MainActor
final class NotificationRowViewTests: XCTestCase {

    func test_parseISODate_withFractionalSeconds_parses() {
        XCTAssertNotNil(NotificationRowView.parseISODate("2026-06-09T10:15:30.123Z"))
    }

    func test_parseISODate_withoutFractionalSeconds_parses() {
        XCTAssertNotNil(NotificationRowView.parseISODate("2026-06-09T10:15:30Z"))
    }

    func test_parseISODate_invalid_returnsNil() {
        XCTAssertNil(NotificationRowView.parseISODate("not a date"))
        XCTAssertNil(NotificationRowView.parseISODate(""))
    }

    func test_parseISODate_fractionalAndWhole_resolveToSameInstant() {
        // "…30Z" falls through to the whole-second formatter; "…30.000Z" parses
        // with the fractional one. Both denote the same instant.
        let whole = NotificationRowView.parseISODate("2026-06-09T10:15:30Z")
        let frac = NotificationRowView.parseISODate("2026-06-09T10:15:30.000Z")
        XCTAssertNotNil(whole)
        XCTAssertEqual(whole, frac)
    }

    // MARK: - Une conversation protégée (#26800)

    private func makeMessage(type: String = "new_message") throws -> APINotification {
        try JSONDecoder().decode(APINotification.self, from: Data(#"""
        {"id":"n1","userId":"me","type":"\#(type)","priority":"normal",
         "title":"Awa Ndiaye","subtitle":"Famille","content":"On se voit dimanche",
         "actor":{"id":"a1","username":"awa","displayName":"Awa Ndiaye","avatar":"https://gate.meeshy.me/a.jpg"},
         "context":{"conversationId":"c1","conversationTitle":"Famille","conversationType":"group"},
         "metadata":{"postThumbnailUrl":"https://gate.meeshy.me/p.jpg"},
         "state":{"isRead":false,"readAt":null,"createdAt":"2026-12-29T17:00:00.000Z"}}
        """#.utf8))
    }

    func test_protectedRow_showsNeitherTheSenderNorTheGroupNorTheText() throws {
        let row = NotificationRowView(notification: try makeMessage(), protectedTitle: "Conversation protégée")

        XCTAssertEqual(row.presentation, .protected(title: "Conversation protégée"))
        XCTAssertNil(row.thumbnailURL)
    }

    /// VoiceOver lit ce que l'œil voit : une ligne tue à l'écran ne se dit pas à voix haute.
    func test_protectedRow_saysNothingMoreToVoiceOver() throws {
        let spoken = NotificationRowView(notification: try makeMessage(), protectedTitle: "Conversation protégée").accessibilityDescription

        XCTAssertTrue(spoken.contains("Conversation protégée"))
        ["Awa", "Famille", "dimanche"].forEach { XCTAssertFalse(spoken.contains($0), $0) }
    }

    /// « Écrire à Awa » nommerait la personne que la ligne vient de taire.
    func test_protectedRow_offersNoGestureTowardsThePerson() throws {
        let joined = try makeMessage(type: "contact_joined")

        XCTAssertFalse(NotificationRowView(notification: joined).quickActions.isEmpty)
        XCTAssertTrue(NotificationRowView(notification: joined, protectedTitle: "Conversation protégée").quickActions.isEmpty)
    }

    func test_ordinaryRow_staysWhole() throws {
        let row = NotificationRowView(notification: try makeMessage())

        XCTAssertEqual(row.presentation.title, "Awa Ndiaye")
        XCTAssertNotNil(row.thumbnailURL)
    }

    /// Poser un code sur la conversation, cloche ouverte, doit redessiner sa ligne.
    func test_rowsDifferingOnlyByTheProtection_areNotEqual() throws {
        let message = try makeMessage()

        XCTAssertNotEqual(NotificationRowView(notification: message),
                          NotificationRowView(notification: message, protectedTitle: "Conversation protégée"))
    }
}
