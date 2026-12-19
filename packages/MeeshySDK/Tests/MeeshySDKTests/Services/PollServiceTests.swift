import XCTest
@testable import MeeshySDK

/// #12640 — les cinq routes du sondage
/// (`services/gateway/src/routes/conversations/polls.ts`), sur les charges que
/// la passerelle sert, décodées par le décodeur d'`APIClient`.
final class PollServiceTests: XCTestCase {

    private let pollsPath = "/conversations/c1/polls"
    private let pollPath = "/conversations/c1/messages/m1/poll"
    private let votePath = "/conversations/c1/messages/m1/poll/vote"
    private let closePath = "/conversations/c1/messages/m1/poll/close"

    private func makeSUT() -> (service: PollService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (PollService(api: api), api)
    }

    private func classified(statusCode: Int, code: String) -> Error? {
        let verdict = APIFailureVerdict.classify(
            statusCode: statusCode, data: PollFixtures.refusal(code), authKind: .bearer, rejectionPolicy: .structured,
            dailyLimit: nil, slowMode: nil, decoder: MeeshyCoders.decoder(.api)
        )
        guard case .thrown(let error) = verdict else { return nil }
        return error
    }

    // MARK: - create

    func test_create_postsTheDraftToThePollsRoute_andReadsMessageAndPoll() async throws {
        let (service, api) = makeSUT()
        let message = #"{"id":"m1","conversationId":"c1","senderId":"pa","content":"Où dîne-t-on ?","messageType":"poll","createdAt":"2026-12-04T09:00:00.000Z"}"#
        api.stubWire(pollsPath, json: PollFixtures.success(#"{"message":\#(message),"poll":\#(PollFixtures.openNamed)}"#))
        let request = PollCreateRequest(
            question: "Où dîne-t-on ?", options: ["Italien", "Japonais", "Libanais"],
            closesAt: PollFixtures.date("2026-12-10T18:00:00.000Z"), clientMessageId: "cid_1", originalLanguage: "fr"
        )

        let creation = try await service.create(conversationId: "c1", request: request)

        XCTAssertEqual(creation.message?.id, "m1")
        XCTAssertEqual(creation.poll.results.pollId, "p1")
        XCTAssertEqual(creation.poll.results.options.map(\.text), ["Italien", "Japonais", "Libanais"])
        XCTAssertEqual(api.requestCount, 1)
        XCTAssertEqual(api.lastRequest?.endpoint, pollsPath)
        XCTAssertEqual(api.lastRequest?.method, "POST")
        XCTAssertEqual(api.lastRequest?.rejectionPolicy, .structured)
        XCTAssertEqual(api.lastRequest?.bodyJSON?["question"] as? String, "Où dîne-t-on ?")
        XCTAssertEqual(api.lastRequest?.bodyJSON?["options"] as? [String], ["Italien", "Japonais", "Libanais"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["multipleChoice"] as? Bool, false)
        XCTAssertEqual(api.lastRequest?.bodyJSON?["anonymous"] as? Bool, false)
        XCTAssertEqual(api.lastRequest?.bodyJSON?["closesAt"] as? String, "2026-12-10T18:00:00.000Z")
        XCTAssertEqual(api.lastRequest?.bodyJSON?["clientMessageId"] as? String, "cid_1")
        XCTAssertEqual(api.lastRequest?.bodyJSON?["originalLanguage"] as? String, "fr")
    }

    func test_create_withoutOptionals_sendsNoKeyTheStrictSchemaWouldRefuse() async throws {
        let (service, api) = makeSUT()
        api.stubWire(pollsPath, json: PollFixtures.success(#"{"message":null,"poll":\#(PollFixtures.anonymousMultiple)}"#))

        let creation = try await service.create(
            conversationId: "c1", request: PollCreateRequest(question: "Quels soirs ?", options: ["Lundi", "Mardi"], multipleChoice: true, anonymous: true)
        )

        XCTAssertNil(creation.message)
        XCTAssertEqual(creation.poll.myOptionIds, ["o1", "o2"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["anonymous", "multipleChoice", "options", "question"])
    }

    func test_create_inAnEndToEndConversation_throwsE2eeUnsupported() async {
        let (service, api) = makeSUT()
        api.stubError(pollsPath, error: MeeshyError.rejected(APIRejection(statusCode: 409, code: "POLL_E2EE_UNSUPPORTED", message: "refusé")))

        do {
            _ = try await service.create(conversationId: "c1", request: PollCreateRequest(question: "Q ?", options: ["A", "B"]))
            XCTFail("la création aurait dû être refusée")
        } catch {
            XCTAssertEqual(PollErrorCode.refusal(of: error), .e2eeUnsupported)
        }
    }

    // MARK: - results

    func test_results_getsThePollOfTheMessage() async throws {
        let (service, api) = makeSUT()
        api.stubWire(pollPath, json: PollFixtures.success(PollFixtures.openNamed))

        let poll = try await service.results(conversationId: "c1", messageId: "m1")

        XCTAssertEqual(poll, try PollFixtures.viewer(PollFixtures.openNamed))
        XCTAssertEqual(api.lastRequest?.endpoint, pollPath)
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(api.lastRequest?.rejectionPolicy, .structured)
    }

    func test_results_closedPoll_readsItsClosure() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/conversations/c1/messages/m3/poll", json: PollFixtures.success(PollFixtures.closed))

        let poll = try await service.results(conversationId: "c1", messageId: "m3")

        XCTAssertTrue(poll.results.isClosed(now: Date(timeIntervalSince1970: 0)))
    }

    func test_results_messageWithoutPoll_throwsNotFound() async {
        let (service, api) = makeSUT()
        api.stubError(pollPath, error: MeeshyError.rejected(APIRejection(statusCode: 404, code: "POLL_NOT_FOUND", message: "Poll not found")))

        do {
            _ = try await service.results(conversationId: "c1", messageId: "m1")
            XCTFail("la lecture aurait dû être refusée")
        } catch {
            XCTAssertEqual(PollErrorCode.refusal(of: error), .notFound)
        }
    }

    // MARK: - vote

    func test_vote_putsTheWholeChoice_andReadsTheServedCounts() async throws {
        let (service, api) = makeSUT()
        api.stubWire(votePath, json: PollFixtures.success(PollFixtures.anonymousMultiple))

        let poll = try await service.vote(conversationId: "c1", messageId: "m1", optionIds: ["o1", "o2"])

        XCTAssertEqual(poll.myOptionIds, ["o1", "o2"])
        XCTAssertEqual(api.lastRequest?.endpoint, votePath)
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.rejectionPolicy, .structured)
        XCTAssertEqual(api.lastRequest?.bodyJSON?["optionIds"] as? [String], ["o1", "o2"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?.count, 1)
    }

    func test_vote_onAClosedPoll_throwsClosed() async {
        let (service, api) = makeSUT()
        api.stubError(votePath, error: MeeshyError.rejected(APIRejection(statusCode: 409, code: "POLL_CLOSED", message: "POLL_CLOSED")))

        do {
            _ = try await service.vote(conversationId: "c1", messageId: "m1", optionIds: ["o1"])
            XCTFail("le vote aurait dû être refusé")
        } catch {
            XCTAssertEqual(PollErrorCode.refusal(of: error), .closed)
        }
    }

    // MARK: - retractVote

    func test_retractVote_deletesTheVote_andReadsTheServedCounts() async throws {
        let (service, api) = makeSUT()
        api.stubWire(votePath, json: PollFixtures.success(PollFixtures.closed))

        let poll = try await service.retractVote(conversationId: "c1", messageId: "m1")

        XCTAssertEqual(poll.myOptionIds, [])
        XCTAssertEqual(api.lastRequest?.endpoint, votePath)
        XCTAssertEqual(api.lastRequest?.method, "DELETE")
        XCTAssertEqual(api.lastRequest?.rejectionPolicy, .structured)
        XCTAssertNil(api.lastRequest?.bodyJSON)
    }

    // MARK: - close

    func test_close_postsToTheCloseRoute_andReadsTheFinalCounts() async throws {
        let (service, api) = makeSUT()
        api.stubWire(closePath, json: PollFixtures.success(PollFixtures.closed))

        let poll = try await service.close(conversationId: "c1", messageId: "m1")

        XCTAssertNotNil(poll.results.closedAt)
        XCTAssertEqual(api.lastRequest?.endpoint, closePath)
        XCTAssertEqual(api.lastRequest?.method, "POST")
        XCTAssertEqual(api.lastRequest?.rejectionPolicy, .structured)
    }

    func test_close_byAnotherMember_throwsNotCreator() async {
        let (service, api) = makeSUT()
        api.stubError(closePath, error: MeeshyError.forbidden(reason: "POLL_NOT_CREATOR", body: PollFixtures.refusal("POLL_NOT_CREATOR")))

        do {
            _ = try await service.close(conversationId: "c1", messageId: "m1")
            XCTFail("la fermeture aurait dû être refusée")
        } catch {
            XCTAssertEqual(PollErrorCode.refusal(of: error), .notCreator)
        }
    }

    // MARK: - Le refus tel que le transport le lève

    func test_refusal_readsEveryPollCodeOffTheGatewayEnvelope() throws {
        let served: [(status: Int, code: PollErrorCode)] = [
            (409, .e2eeUnsupported), (404, .notFound), (409, .closed), (400, .invalidChoice), (403, .notCreator), (400, .closesAtPast),
        ]

        XCTAssertEqual(Set(served.map(\.code)), Set(PollErrorCode.allCases))
        for (status, code) in served {
            let error = try XCTUnwrap(classified(statusCode: status, code: code.rawValue), code.rawValue)
            XCTAssertEqual(PollErrorCode.refusal(of: error), code, code.rawValue)
        }
    }

    func test_refusal_isNilForWhatIsNotAPollRefusal() throws {
        let unknownCode = try XCTUnwrap(classified(statusCode: 409, code: "CODE_DU_FUTUR"))
        let plainForbidden = MeeshyError.forbidden(reason: "You are not a participant of this conversation", body: Data("{}".utf8))

        XCTAssertNil(PollErrorCode.refusal(of: unknownCode))
        XCTAssertNil(PollErrorCode.refusal(of: plainForbidden))
        XCTAssertNil(PollErrorCode.refusal(of: MeeshyError.forbidden(reason: nil, body: nil)))
        XCTAssertNil(PollErrorCode.refusal(of: MeeshyError.server(statusCode: 500, message: "panne")))
        XCTAssertNil(PollErrorCode.refusal(of: URLError(.notConnectedToInternet)))
    }

    // MARK: - Le double

    func test_mock_recordsEachGestureAndServesItsStub() async throws {
        let mock = MockPollService()
        let poll = try PollFixtures.viewer(PollFixtures.openNamed)
        let request = PollCreateRequest(question: "Q ?", options: ["A", "B"])
        mock.createResult = .success(PollCreation(message: nil, poll: poll))
        mock.resultsResult = .success(poll)
        mock.voteResult = .success(poll.withMyChoice(["o2"]))
        mock.retractVoteResult = .success(poll.withMyChoice([]))
        mock.closeResult = .failure(MeeshyError.forbidden(reason: nil, body: PollFixtures.refusal("POLL_NOT_CREATOR")))

        let created = try await mock.create(conversationId: "c1", request: request)
        let read = try await mock.results(conversationId: "c1", messageId: "m1")
        let voted = try await mock.vote(conversationId: "c1", messageId: "m1", optionIds: ["o2"])
        let retracted = try await mock.retractVote(conversationId: "c1", messageId: "m1")

        XCTAssertEqual(created.poll, poll)
        XCTAssertEqual(read, poll)
        XCTAssertEqual(voted.myOptionIds, ["o2"])
        XCTAssertEqual(retracted.myOptionIds, [])
        XCTAssertEqual(mock.createCalls, [.init(conversationId: "c1", request: request)])
        XCTAssertEqual(mock.resultsCalls, [.init(conversationId: "c1", messageId: "m1")])
        XCTAssertEqual(mock.voteCalls, [.init(conversationId: "c1", messageId: "m1", optionIds: ["o2"])])
        XCTAssertEqual(mock.retractVoteCalls, [.init(conversationId: "c1", messageId: "m1")])
        do {
            _ = try await mock.close(conversationId: "c1", messageId: "m1")
            XCTFail("la fermeture aurait dû être refusée")
        } catch {
            XCTAssertEqual(PollErrorCode.refusal(of: error), .notCreator)
        }
        XCTAssertEqual(mock.closeCallCount, 1)
    }
}
