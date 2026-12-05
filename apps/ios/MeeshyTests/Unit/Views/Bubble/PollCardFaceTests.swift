import XCTest
import MeeshySDK
@testable import Meeshy

/// La carte de sondage (#12640), dans ce qu'elle a de pur : ce qu'un message
/// porte, ce que la carte montre d'un sondage servi, et ce qu'elle dit.
@MainActor
final class PollCardFaceTests: XCTestCase {

    private static let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func makeMessage(content: String = "Où dîner ?", type: MeeshyMessage.MessageType = .poll) -> MeeshyMessage {
        MeeshyMessage(
            id: "m1",
            conversationId: "c1",
            senderId: "u2",
            content: content,
            originalLanguage: "fr",
            messageType: type,
            senderName: "Bob",
            cachedTimeString: "12:34"
        )
    }

    private func build(_ message: MeeshyMessage) -> BubbleContent {
        BubbleContent(message: message, translations: [], preferredTranslation: nil, currentUserId: "u1")
    }

    private func makePoll(
        multipleChoice: Bool = false,
        anonymous: Bool = false,
        closesAt: Date? = nil,
        closedAt: Date? = nil,
        votes: [Int] = [3, 1],
        voters: [[String]?] = [nil, nil],
        mine: [String] = []
    ) -> PollViewerResults {
        let ids = ["a", "b"]
        let texts = ["Pizza", "Sushi"]
        let results = PollResults(
            pollId: "poll-1", messageId: "m1", conversationId: "c1",
            question: "Où dîner ?", multipleChoice: multipleChoice, anonymous: anonymous,
            closesAt: closesAt, closedAt: closedAt, totalVoters: votes.reduce(0, +),
            options: ids.indices.map {
                PollOptionResult(id: ids[$0], text: texts[$0], votes: votes[$0], voterParticipantIds: voters[$0])
            }
        )
        return PollViewerResults(results: results, myOptionIds: mine)
    }

    private func row(isMine: Bool = false, percent: Int = 75, votes: Int = 3) -> PollOptionRow {
        PollOptionRow(id: "a", text: "Pizza", votes: votes, percent: percent, isMine: isMine, voterParticipantIds: nil)
    }

    // MARK: - Ce qu'un message porte

    func test_pollReference_pollMessage_namesItsConversationAndMessage() {
        XCTAssertEqual(PollReference(message: makeMessage()), PollReference(conversationId: "c1", messageId: "m1"))
    }

    func test_pollReference_textMessage_isNil() {
        XCTAssertNil(PollReference(message: makeMessage(type: .text)))
    }

    func test_bubbleContent_pollMessage_carriesThePollUnderItsQuestion() {
        let content = build(makeMessage())

        XCTAssertEqual(content.poll, PollReference(conversationId: "c1", messageId: "m1"))
        XCTAssertEqual(content.text?.raw, "Où dîner ?")
    }

    func test_bubbleContent_textMessage_carriesNoPoll() {
        XCTAssertNil(build(makeMessage(type: .text)).poll)
    }

    func test_bubbleContent_emojiOnlyQuestion_staysInTheBubbleThatHostsTheCard() {
        let content = build(makeMessage(content: "🍕"))

        XCTAssertFalse(content.isEmojiOnly)
        XCTAssertNotNil(content.poll)
    }

    func test_bubbleContent_emojiOnlyText_isStillAFreeEmoji() {
        XCTAssertTrue(build(makeMessage(content: "🍕", type: .text)).isEmojiOnly)
    }

    func test_bubbleContent_equality_seesThePoll() {
        let poll = build(makeMessage())
        var other = poll
        other.poll = nil

        XCTAssertNotEqual(poll, other)
    }

    // MARK: - Ce que la carte montre

    func test_face_servedPoll_projectsShareCountAndMyChoice() {
        let face = PollCardFace(poll: makePoll(votes: [3, 1], mine: ["b"]), now: Self.now)

        XCTAssertEqual(face.messageId, "m1")
        XCTAssertEqual(face.question, "Où dîner ?")
        XCTAssertEqual(face.totalVoters, 4)
        XCTAssertEqual(face.rows.map(\.id), ["a", "b"])
        XCTAssertEqual(face.rows.map(\.votes), [3, 1])
        XCTAssertEqual(face.rows.map(\.percent), [75, 25])
        XCTAssertEqual(face.rows.map(\.isMine), [false, true])
    }

    func test_face_noVote_hasNoShare() {
        let face = PollCardFace(poll: makePoll(votes: [0, 0]), now: Self.now)

        XCTAssertEqual(face.rows.map(\.percent), [0, 0])
        XCTAssertEqual(face.totalVoters, 0)
    }

    func test_face_openPoll_isOpen() {
        XCTAssertTrue(PollCardFace(poll: makePoll(), now: Self.now).isOpen)
    }

    func test_face_closedByItsAuthor_isClosed() {
        let face = PollCardFace(poll: makePoll(closedAt: Self.now.addingTimeInterval(-1)), now: Self.now)

        XCTAssertFalse(face.isOpen)
    }

    func test_face_pastItsDeadline_isClosed() {
        let face = PollCardFace(poll: makePoll(closesAt: Self.now.addingTimeInterval(-1)), now: Self.now)

        XCTAssertFalse(face.isOpen)
    }

    func test_face_namedPoll_keepsTheVotersOfEachOption() {
        let face = PollCardFace(poll: makePoll(voters: [["p1", "p2"], []]), now: Self.now)

        XCTAssertEqual(face.rows.map(\.voterParticipantIds), [["p1", "p2"], []])
        XCTAssertFalse(face.anonymous)
    }

    func test_face_anonymousPoll_hasNoVoters() {
        let face = PollCardFace(poll: makePoll(anonymous: true), now: Self.now)

        XCTAssertTrue(face.anonymous)
        XCTAssertEqual(face.rows.map(\.voterParticipantIds), [nil, nil])
    }

    // MARK: - Cache d'abord

    func test_phase_knownPoll_isShownEvenWhenTheLastReadMissed() {
        let poll = makePoll()

        XCTAssertEqual(PollCardPhase.of(poll: poll, missed: true, now: Self.now), .shown(PollCardFace(poll: poll, now: Self.now)))
    }

    func test_phase_emptyCache_isLoading() {
        XCTAssertEqual(PollCardPhase.of(poll: nil, missed: false, now: Self.now), .loading)
    }

    func test_phase_emptyCacheAfterAMissedRead_isUnavailable() {
        XCTAssertEqual(PollCardPhase.of(poll: nil, missed: true, now: Self.now), .unavailable)
    }

    // MARK: - Ce qu'un vote manqué dit

    func test_notice_closedRefusal_isClosed() {
        let refusal = MeeshyError.rejected(APIRejection(statusCode: 409, code: PollErrorCode.closed.rawValue, message: "refus"))

        XCTAssertEqual(PollVoteNotice.of(refusal), .closed)
    }

    func test_notice_networkLoss_isOffline() {
        XCTAssertEqual(PollVoteNotice.of(MeeshyError.network(.noConnection)), .offline)
        XCTAssertEqual(PollVoteNotice.of(URLError(.notConnectedToInternet)), .offline)
    }

    func test_notice_anyOtherFailure_isFailed() {
        let refusal = MeeshyError.rejected(APIRejection(statusCode: 400, code: PollErrorCode.invalidChoice.rawValue, message: "refus"))

        XCTAssertEqual(PollVoteNotice.of(refusal), .failed)
        XCTAssertEqual(PollVoteNotice.of(MeeshyError.server(statusCode: 500, message: "panne")), .failed)
    }

    // MARK: - Ce que la carte dit

    func test_optionSummary_announcesTextShareAndCount() {
        let summary = PollCardCopy.optionSummary(row(percent: 75, votes: 3))

        XCTAssertTrue(summary.contains("Pizza"))
        XCTAssertTrue(summary.contains(LocalizedNumber.percent(75)))
        XCTAssertTrue(summary.contains(LocalizedNumber.exact(3)))
        XCTAssertFalse(summary.contains(PollCardCopy.mine))
    }

    func test_optionSummary_myChoice_saysSo() {
        XCTAssertTrue(PollCardCopy.optionSummary(row(isMine: true)).hasSuffix(PollCardCopy.mine))
    }

    func test_mode_openPoll_saysHowManyAnswers() {
        XCTAssertEqual(PollCardCopy.mode(of: PollCardFace(poll: makePoll(), now: Self.now)), PollCardCopy.single)
        XCTAssertEqual(PollCardCopy.mode(of: PollCardFace(poll: makePoll(multipleChoice: true), now: Self.now)), PollCardCopy.multiple)
    }

    func test_mode_closedPoll_saysClosed() {
        let face = PollCardFace(poll: makePoll(multipleChoice: true, closedAt: Self.now.addingTimeInterval(-1)), now: Self.now)

        XCTAssertEqual(PollCardCopy.mode(of: face), PollCardCopy.closed)
    }

    func test_voters_carriesTheCount() {
        XCTAssertTrue(PollCardCopy.voters(12).contains(LocalizedNumber.exact(12)))
    }

    func test_symbol_singleChoiceIsARound_multipleChoiceIsABox() {
        XCTAssertEqual(PollCardCopy.symbol(isMine: false, multipleChoice: false), "circle")
        XCTAssertEqual(PollCardCopy.symbol(isMine: true, multipleChoice: false), "checkmark.circle.fill")
        XCTAssertEqual(PollCardCopy.symbol(isMine: false, multipleChoice: true), "square")
        XCTAssertEqual(PollCardCopy.symbol(isMine: true, multipleChoice: true), "checkmark.square.fill")
    }
}
