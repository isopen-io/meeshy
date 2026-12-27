import XCTest
@testable import MeeshySDK

/// #26295 — le journal des épiages de la session, dérivé des épieurs montrés avant et après, à l'heure du client.
final class ConversationPeekJournalTests: XCTestCase {

    private let start = Date(timeIntervalSince1970: 1_000)

    private func at(_ seconds: TimeInterval) -> Date { start.addingTimeInterval(seconds) }

    private func peeked(_ users: Set<String> = ["awa"], in conversation: String = "c") -> ConversationPeekJournal {
        ConversationPeekJournal().noting(before: [:], after: [conversation: users], at: start)
    }

    func test_appearing_opensASession() {
        let sessions = peeked().sessions(in: "c")

        XCTAssertEqual(sessions.map(\.userId), ["awa"])
        XCTAssertEqual(sessions.map(\.startedAt), [start])
        XCTAssertEqual(sessions.map(\.isOngoing), [true])
    }

    func test_disappearing_closesItAtThatInstant() {
        let journal = peeked().noting(before: ["c": ["awa"]], after: [:], at: at(12))

        XCTAssertEqual(journal.sessions(in: "c").map(\.startedAt), [start])
        XCTAssertEqual(journal.sessions(in: "c").map(\.endedAt), [at(12)])
    }

    func test_renewal_writesNothing() {
        let journal = peeked()

        XCTAssertEqual(journal.noting(before: ["c": ["awa"]], after: ["c": ["awa"]], at: at(20)), journal)
    }

    func test_peekingAgain_opensANewSession_shownFirst() {
        let journal = peeked()
            .noting(before: ["c": ["awa"]], after: [:], at: at(5))
            .noting(before: [:], after: ["c": ["awa"]], at: at(8))

        XCTAssertEqual(journal.sessions(in: "c").map(\.startedAt), [at(8), start], "la plus récente d'abord")
        XCTAssertEqual(journal.sessions(in: "c").map(\.isOngoing), [true, false])
    }

    func test_oneLeaves_theOtherStaysOngoing() {
        let journal = peeked(["awa", "kofi"]).noting(before: ["c": ["awa", "kofi"]], after: ["c": ["kofi"]], at: at(5))
        let ongoing = journal.sessions(in: "c").filter(\.isOngoing).map(\.userId)

        XCTAssertEqual(ongoing, ["kofi"])
    }

    // MARK: - La coupure de notre lien

    func test_linkLost_closesAtTheCut_andTheSamePersonReannouncedInTimeReopensTheSameLine() {
        let cut = peeked().noting(before: ["c": ["awa"]], after: [:], at: at(10), cause: .linkLost)
        XCTAssertEqual(cut.sessions(in: "c").map(\.endedAt), [at(10)])

        let back = cut.noting(before: [:], after: ["c": ["awa"]], at: at(10 + ConversationPeekingTiming.clientExpiry))

        XCTAssertEqual(back.sessions(in: "c").map(\.id), cut.sessions(in: "c").map(\.id))
        XCTAssertEqual(back.sessions(in: "c").map(\.startedAt), [start])
        XCTAssertEqual(back.sessions(in: "c").map(\.isOngoing), [true])
    }

    func test_linkLost_reannouncedTooLate_isANewSession() {
        let back = peeked()
            .noting(before: ["c": ["awa"]], after: [:], at: at(10), cause: .linkLost)
            .noting(before: [:], after: ["c": ["awa"]], at: at(11 + ConversationPeekingTiming.clientExpiry))

        XCTAssertEqual(back.sessions(in: "c").map(\.isOngoing), [true, false])
    }

    func test_linkLost_anotherPersonDoesNotReopenTheLine() {
        let back = peeked()
            .noting(before: ["c": ["awa"]], after: [:], at: at(10), cause: .linkLost)
            .noting(before: [:], after: ["c": ["kofi"]], at: at(12))

        XCTAssertEqual(back.sessions(in: "c").map(\.userId), ["kofi", "awa"])
        XCTAssertEqual(back.sessions(in: "c").map(\.isOngoing), [true, false])
    }

    // MARK: - Les bornes

    func test_aConversationKeepsItsFiftyLatestSessions() {
        let journal = (0..<60).reduce(ConversationPeekJournal()) { journal, turn in
            journal
                .noting(before: [:], after: ["c": ["awa"]], at: at(Double(turn) * 10))
                .noting(before: ["c": ["awa"]], after: [:], at: at(Double(turn) * 10 + 5))
        }

        XCTAssertEqual(journal.sessions(in: "c").count, 50)
        XCTAssertEqual(journal.sessions(in: "c").first?.startedAt, at(590))
        XCTAssertEqual(journal.sessions(in: "c").last?.startedAt, at(100))
    }

    func test_theJournalKeepsTheTwoHundredLatestConversations() {
        let journal = (0..<203).reduce(ConversationPeekJournal()) { journal, turn in
            journal
                .noting(before: [:], after: ["c\(turn)": ["awa"]], at: at(Double(turn) * 10))
                .noting(before: ["c\(turn)": ["awa"]], after: [:], at: at(Double(turn) * 10 + 5))
        }

        XCTAssertEqual(journal.conversationIds.count, 200)
        XCTAssertTrue(journal.conversationIds.isDisjoint(with: ["c0", "c1", "c2"]))
    }
}
