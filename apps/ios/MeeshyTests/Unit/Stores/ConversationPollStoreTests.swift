import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// Les sondages d'une conversation (#12640) : cache d'abord, vote optimiste et
/// son retour arrière, décomptes en direct, sondage clos.
@MainActor
final class ConversationPollStoreTests: XCTestCase {

    private static let conversationId = "conversation-1"
    private static let messageId = "message-1"
    private static let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func makePoll(
        messageId: String = ConversationPollStoreTests.messageId,
        conversationId: String = ConversationPollStoreTests.conversationId,
        multipleChoice: Bool = false,
        closedAt: Date? = nil,
        votes: [Int] = [0, 0, 0],
        mine: [String] = []
    ) -> PollViewerResults {
        let ids = ["a", "b", "c"]
        let texts = ["Pizza", "Sushi", "Tacos"]
        let results = PollResults(
            pollId: "poll-\(messageId)", messageId: messageId, conversationId: conversationId,
            question: "Où dîner ?", multipleChoice: multipleChoice, anonymous: false,
            closesAt: nil, closedAt: closedAt, totalVoters: votes.reduce(0, +),
            options: ids.indices.map { PollOptionResult(id: ids[$0], text: texts[$0], votes: votes[$0]) }
        )
        return PollViewerResults(results: results, myOptionIds: mine)
    }

    private func makeSUT(
        service: MockPollService,
        voted: PassthroughSubject<PollResults, Never> = PassthroughSubject(),
        closed: PassthroughSubject<PollResults, Never> = PassthroughSubject()
    ) -> ConversationPollStore {
        ConversationPollStore(
            conversationId: Self.conversationId,
            service: service,
            voted: voted.eraseToAnyPublisher(),
            closed: closed.eraseToAnyPublisher(),
            now: { Self.now }
        )
    }

    private func makeLoadedSUT(
        _ poll: PollViewerResults,
        service: MockPollService = MockPollService()
    ) async -> ConversationPollStore {
        service.resultsResult = .success(poll)
        let sut = makeSUT(service: service)
        await sut.appeared(poll.results.messageId)
        return sut
    }

    private func rejection(_ code: PollErrorCode, status: Int = 409) -> Error {
        MeeshyError.rejected(APIRejection(statusCode: status, code: code.rawValue, message: "refus"))
    }

    private func choice(_ sut: ConversationPollStore) -> [String]? {
        sut.polls[Self.messageId]?.myOptionIds
    }

    // MARK: - Cache d'abord

    func test_phase_unknownPoll_isLoading() {
        let sut = makeSUT(service: MockPollService())

        XCTAssertEqual(sut.phase(of: Self.messageId), .loading)
    }

    func test_appeared_served_showsThePoll() async {
        let poll = makePoll(votes: [2, 1, 0], mine: ["a"])
        let service = MockPollService()

        let sut = await makeLoadedSUT(poll, service: service)

        XCTAssertEqual(sut.phase(of: Self.messageId), .shown(PollCardFace(poll: poll, now: Self.now)))
        XCTAssertEqual(service.resultsCalls, [.init(conversationId: Self.conversationId, messageId: Self.messageId)])
    }

    func test_appeared_twice_readsOnce() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(), service: service)

        await sut.appeared(Self.messageId)

        XCTAssertEqual(service.resultsCallCount, 1)
    }

    func test_appeared_failureOnEmptyCache_isUnavailableAndRetriesNextTime() async {
        let service = MockPollService()
        service.resultsResult = .failure(MeeshyError.network(.noConnection))
        let sut = makeSUT(service: service)

        await sut.appeared(Self.messageId)
        XCTAssertEqual(sut.phase(of: Self.messageId), .unavailable)

        let poll = makePoll()
        service.resultsResult = .success(poll)
        await sut.appeared(Self.messageId)

        XCTAssertEqual(sut.phase(of: Self.messageId), .shown(PollCardFace(poll: poll, now: Self.now)))
        XCTAssertEqual(service.resultsCallCount, 2)
    }

    func test_reload_failureOnKnownPoll_keepsItShown() async {
        let poll = makePoll(votes: [1, 0, 0])
        let service = MockPollService()
        let sut = await makeLoadedSUT(poll, service: service)
        service.resultsResult = .failure(MeeshyError.network(.timeout))

        await sut.reload(Self.messageId)

        XCTAssertEqual(sut.phase(of: Self.messageId), .shown(PollCardFace(poll: poll, now: Self.now)))
    }

    func test_reload_served_replacesTheKnownPoll() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(votes: [1, 0, 0]), service: service)
        let fresher = makePoll(votes: [1, 4, 0], mine: ["b"])
        service.resultsResult = .success(fresher)

        await sut.reload(Self.messageId)

        XCTAssertEqual(sut.polls[Self.messageId], fresher)
    }

    // MARK: - Vote optimiste

    func test_vote_singleChoice_showsTheChoiceBeforeTheGatewayAnswers() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(), service: service)
        let served = makePoll(votes: [0, 1, 0], mine: ["b"])
        service.voteResult = .success(served)
        var seen: [[String]] = []
        let observation = sut.$polls.dropFirst().sink { seen.append($0[Self.messageId]?.myOptionIds ?? []) }

        await sut.vote(messageId: Self.messageId, optionId: "b")
        observation.cancel()

        XCTAssertEqual(seen.first, ["b"])
        XCTAssertEqual(sut.polls[Self.messageId], served)
        XCTAssertEqual(service.voteCalls, [.init(conversationId: Self.conversationId, messageId: Self.messageId, optionIds: ["b"])])
        XCTAssertNil(sut.notices[Self.messageId])
    }

    func test_vote_singleChoice_anotherOptionReplacesTheChoice() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(votes: [1, 0, 0], mine: ["a"]), service: service)
        service.voteResult = .success(makePoll(votes: [0, 0, 1], mine: ["c"]))

        await sut.vote(messageId: Self.messageId, optionId: "c")

        XCTAssertEqual(service.voteCalls.last?.optionIds, ["c"])
        XCTAssertEqual(choice(sut), ["c"])
    }

    func test_vote_singleChoice_sameOptionRetractsTheVote() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(votes: [1, 0, 0], mine: ["a"]), service: service)
        service.retractVoteResult = .success(makePoll())

        await sut.vote(messageId: Self.messageId, optionId: "a")

        XCTAssertEqual(service.retractVoteCalls, [.init(conversationId: Self.conversationId, messageId: Self.messageId)])
        XCTAssertEqual(service.voteCallCount, 0)
        XCTAssertEqual(choice(sut), [])
    }

    func test_vote_multipleChoice_addsToTheChoice() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(multipleChoice: true, votes: [1, 0, 0], mine: ["a"]), service: service)
        service.voteResult = .success(makePoll(multipleChoice: true, votes: [1, 0, 1], mine: ["a", "c"]))

        await sut.vote(messageId: Self.messageId, optionId: "c")

        XCTAssertEqual(service.voteCalls.last?.optionIds.sorted(), ["a", "c"])
        XCTAssertEqual(choice(sut)?.sorted(), ["a", "c"])
    }

    func test_vote_multipleChoice_uncheckingOneKeepsTheOthers() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(multipleChoice: true, votes: [1, 1, 0], mine: ["a", "b"]), service: service)
        service.voteResult = .success(makePoll(multipleChoice: true, votes: [0, 1, 0], mine: ["b"]))

        await sut.vote(messageId: Self.messageId, optionId: "a")

        XCTAssertEqual(service.voteCalls.last?.optionIds, ["b"])
        XCTAssertEqual(choice(sut), ["b"])
    }

    func test_vote_unknownOption_sendsNothing() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(), service: service)

        await sut.vote(messageId: Self.messageId, optionId: "zz")

        XCTAssertEqual(service.voteCallCount + service.retractVoteCallCount, 0)
        XCTAssertEqual(choice(sut), [])
    }

    func test_vote_unknownPoll_sendsNothing() async {
        let service = MockPollService()
        let sut = makeSUT(service: service)

        await sut.vote(messageId: Self.messageId, optionId: "a")

        XCTAssertEqual(service.voteCallCount + service.retractVoteCallCount, 0)
    }

    // MARK: - Retour arrière

    func test_vote_offline_restoresTheConfirmedChoiceAndSaysSo() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(votes: [1, 0, 0], mine: ["a"]), service: service)
        service.voteResult = .failure(MeeshyError.network(.noConnection))

        await sut.vote(messageId: Self.messageId, optionId: "b")

        XCTAssertEqual(choice(sut), ["a"])
        XCTAssertEqual(sut.notices[Self.messageId], .offline)
    }

    func test_vote_serverFailure_restoresTheConfirmedChoiceAndSaysSo() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(), service: service)
        service.voteResult = .failure(MeeshyError.server(statusCode: 500, message: "panne"))

        await sut.vote(messageId: Self.messageId, optionId: "b")

        XCTAssertEqual(choice(sut), [])
        XCTAssertEqual(sut.notices[Self.messageId], .failed)
    }

    func test_vote_failedRetract_restoresTheVote() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(votes: [1, 0, 0], mine: ["a"]), service: service)
        service.retractVoteResult = .failure(URLError(.notConnectedToInternet))

        await sut.vote(messageId: Self.messageId, optionId: "a")

        XCTAssertEqual(choice(sut), ["a"])
        XCTAssertEqual(sut.notices[Self.messageId], .offline)
    }

    func test_vote_afterAFailure_theNextGestureClearsTheNotice() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(), service: service)
        service.voteResult = .failure(MeeshyError.network(.timeout))
        await sut.vote(messageId: Self.messageId, optionId: "b")
        service.voteResult = .success(makePoll(votes: [0, 1, 0], mine: ["b"]))

        await sut.vote(messageId: Self.messageId, optionId: "b")

        XCTAssertNil(sut.notices[Self.messageId])
        XCTAssertEqual(choice(sut), ["b"])
    }

    // MARK: - Sondage clos

    func test_vote_closedPoll_sendsNothingAndSaysSo() async {
        let service = MockPollService()
        let closed = makePoll(closedAt: Self.now.addingTimeInterval(-60), votes: [1, 0, 0], mine: ["a"])
        let sut = await makeLoadedSUT(closed, service: service)

        await sut.vote(messageId: Self.messageId, optionId: "b")

        XCTAssertEqual(service.voteCallCount + service.retractVoteCallCount, 0)
        XCTAssertEqual(choice(sut), ["a"])
        XCTAssertEqual(sut.notices[Self.messageId], .closed)
    }

    func test_vote_refusedAsClosed_restoresTheChoiceAndRereadsThePoll() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(votes: [1, 0, 0], mine: ["a"]), service: service)
        let closed = makePoll(closedAt: Self.now.addingTimeInterval(-1), votes: [1, 2, 0], mine: ["a"])
        service.voteResult = .failure(rejection(.closed))
        service.resultsResult = .success(closed)

        await sut.vote(messageId: Self.messageId, optionId: "b")

        XCTAssertEqual(sut.notices[Self.messageId], .closed)
        XCTAssertEqual(sut.polls[Self.messageId], closed)
        XCTAssertEqual(service.resultsCallCount, 2)
    }

    // MARK: - En direct

    func test_receive_knownPoll_replacesTheCountsAndKeepsMyChoice() async {
        let sut = await makeLoadedSUT(makePoll(votes: [1, 0, 0], mine: ["a"]))
        let pushed = makePoll(votes: [1, 3, 0]).results

        sut.receive(pushed)

        XCTAssertEqual(sut.polls[Self.messageId], PollViewerResults(results: pushed, myOptionIds: ["a"]))
    }

    func test_receive_closedPoll_closesTheCard() async {
        let sut = await makeLoadedSUT(makePoll(votes: [1, 0, 0], mine: ["a"]))

        sut.receive(makePoll(closedAt: Self.now.addingTimeInterval(-1), votes: [1, 0, 0]).results)

        guard case .shown(let face) = sut.phase(of: Self.messageId) else { return XCTFail("le sondage reste montré") }
        XCTAssertFalse(face.isOpen)
    }

    func test_receive_anotherConversation_isIgnored() async {
        let known = makePoll(votes: [1, 0, 0])
        let sut = await makeLoadedSUT(known)

        sut.receive(makePoll(conversationId: "conversation-2", votes: [9, 9, 9]).results)

        XCTAssertEqual(sut.polls[Self.messageId], known)
    }

    func test_receive_pollNeverRead_isNotInvented() {
        let sut = makeSUT(service: MockPollService())

        sut.receive(makePoll(votes: [1, 0, 0]).results)

        XCTAssertTrue(sut.polls.isEmpty)
    }

    func test_votedChannel_reachesTheStore() async {
        let service = MockPollService()
        service.resultsResult = .success(makePoll())
        let voted = PassthroughSubject<PollResults, Never>()
        let sut = makeSUT(service: service, voted: voted)
        await sut.appeared(Self.messageId)
        let received = expectation(description: "poll:voted appliqué")
        let observation = sut.$polls.dropFirst().sink { _ in received.fulfill() }

        voted.send(makePoll(votes: [0, 2, 0]).results)
        await fulfillment(of: [received], timeout: 2)
        observation.cancel()

        XCTAssertEqual(sut.polls[Self.messageId]?.results.totalVoters, 2)
    }

    func test_closedChannel_reachesTheStore() async {
        let service = MockPollService()
        service.resultsResult = .success(makePoll())
        let closed = PassthroughSubject<PollResults, Never>()
        let sut = makeSUT(service: service, closed: closed)
        await sut.appeared(Self.messageId)
        let received = expectation(description: "poll:closed appliqué")
        let observation = sut.$polls.dropFirst().sink { _ in received.fulfill() }

        closed.send(makePoll(closedAt: Self.now.addingTimeInterval(-1)).results)
        await fulfillment(of: [received], timeout: 2)
        observation.cancel()

        XCTAssertEqual(sut.polls[Self.messageId]?.results.isClosed(now: Self.now), true)
    }

    // MARK: - Résultats et clôture

    func test_openResults_namesThePollOfTheSheet() async {
        let sut = await makeLoadedSUT(makePoll())

        sut.openResults(Self.messageId)
        XCTAssertEqual(sut.resultsTarget, PollResultsTarget(messageId: Self.messageId))

        sut.closeResults()
        XCTAssertNil(sut.resultsTarget)
    }

    func test_close_served_closesThePollAndKeepsMyChoice() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(votes: [1, 0, 0], mine: ["a"]), service: service)
        let closed = makePoll(closedAt: Self.now.addingTimeInterval(-1), votes: [1, 0, 0], mine: ["a"])
        service.closeResult = .success(closed)

        await sut.close(Self.messageId)

        XCTAssertEqual(service.closeCalls, [.init(conversationId: Self.conversationId, messageId: Self.messageId)])
        XCTAssertEqual(sut.polls[Self.messageId], closed)
        XCTAssertNil(sut.closeFailures[Self.messageId])
        XCTAssertFalse(sut.closing.contains(Self.messageId))
    }

    func test_close_notCreator_leavesThePollOpenAndSaysSo() async {
        let service = MockPollService()
        let open = makePoll(votes: [1, 0, 0])
        let sut = await makeLoadedSUT(open, service: service)
        service.closeResult = .failure(rejection(.notCreator, status: 403))

        await sut.close(Self.messageId)

        XCTAssertEqual(sut.closeFailures[Self.messageId], .notCreator)
        XCTAssertEqual(sut.polls[Self.messageId], open)
    }

    func test_close_offline_leavesThePollOpenAndSaysSo() async {
        let service = MockPollService()
        let open = makePoll()
        let sut = await makeLoadedSUT(open, service: service)
        service.closeResult = .failure(MeeshyError.network(.noConnection))

        await sut.close(Self.messageId)

        XCTAssertEqual(sut.closeFailures[Self.messageId], .offline)
        XCTAssertEqual(sut.polls[Self.messageId], open)
    }

    func test_close_alreadyClosed_rereadsThePollWithoutAFailure() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(), service: service)
        let closed = makePoll(closedAt: Self.now.addingTimeInterval(-1))
        service.closeResult = .failure(rejection(.closed))
        service.resultsResult = .success(closed)

        await sut.close(Self.messageId)

        XCTAssertNil(sut.closeFailures[Self.messageId])
        XCTAssertEqual(sut.polls[Self.messageId], closed)
    }

    func test_openResults_afterAFailedClose_forgetsTheFailure() async {
        let service = MockPollService()
        let sut = await makeLoadedSUT(makePoll(), service: service)
        service.closeResult = .failure(MeeshyError.server(statusCode: 500, message: "panne"))
        await sut.close(Self.messageId)
        XCTAssertEqual(sut.closeFailures[Self.messageId], .failed)

        sut.openResults(Self.messageId)

        XCTAssertNil(sut.closeFailures[Self.messageId])
    }

    // MARK: - Un magasin par conversation

    func test_stores_sameConversation_returnsTheSameStore() {
        let sut = ConversationPollStores(makeStore: { [self] _ in makeSUT(service: MockPollService()) })

        XCTAssertTrue(sut.store(for: "c1", viewerId: "u1") === sut.store(for: "c1", viewerId: "u1"))
    }

    func test_stores_anotherAccount_forgetsEverything() {
        let sut = ConversationPollStores(makeStore: { [self] _ in makeSUT(service: MockPollService()) })
        let first = sut.store(for: "c1", viewerId: "u1")

        XCTAssertFalse(sut.store(for: "c1", viewerId: "u2") === first)
    }

    func test_stores_beyondCapacity_dropsTheLeastRecentlyOpened() {
        let sut = ConversationPollStores(makeStore: { [self] _ in makeSUT(service: MockPollService()) })
        let first = sut.store(for: "c0", viewerId: "u1")
        let kept = sut.store(for: "c1", viewerId: "u1")
        (2...ConversationPollStores.capacity).forEach { _ = sut.store(for: "c\($0)", viewerId: "u1") }

        XCTAssertTrue(sut.store(for: "c1", viewerId: "u1") === kept)
        XCTAssertFalse(sut.store(for: "c0", viewerId: "u1") === first)
    }
}
