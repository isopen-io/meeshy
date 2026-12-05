import Foundation
import MeeshySDK

/// Le double de `PollServiceProviding` (#12640) : un `Result` par geste, un
/// compteur et les arguments de chaque appel.
final class MockPollService: PollServiceProviding, @unchecked Sendable {
    struct CreateCall: Equatable {
        let conversationId: String
        let request: PollCreateRequest
    }

    struct PollCall: Equatable {
        let conversationId: String
        let messageId: String
    }

    struct VoteCall: Equatable {
        let conversationId: String
        let messageId: String
        let optionIds: [String]
    }

    enum Unstubbed: Error {
        case unstubbed
    }

    init() {}

    // MARK: - Stubbing

    var createResult: Result<PollCreation, Error> = .failure(Unstubbed.unstubbed)
    var resultsResult: Result<PollViewerResults, Error> = .failure(Unstubbed.unstubbed)
    var voteResult: Result<PollViewerResults, Error> = .failure(Unstubbed.unstubbed)
    var retractVoteResult: Result<PollViewerResults, Error> = .failure(Unstubbed.unstubbed)
    var closeResult: Result<PollViewerResults, Error> = .failure(Unstubbed.unstubbed)

    // MARK: - Call Tracking

    private(set) var createCalls: [CreateCall] = []
    private(set) var resultsCalls: [PollCall] = []
    private(set) var voteCalls: [VoteCall] = []
    private(set) var retractVoteCalls: [PollCall] = []
    private(set) var closeCalls: [PollCall] = []

    var createCallCount: Int { createCalls.count }
    var resultsCallCount: Int { resultsCalls.count }
    var voteCallCount: Int { voteCalls.count }
    var retractVoteCallCount: Int { retractVoteCalls.count }
    var closeCallCount: Int { closeCalls.count }

    // MARK: - Protocol Conformance

    func create(conversationId: String, request: PollCreateRequest) async throws -> PollCreation {
        createCalls.append(CreateCall(conversationId: conversationId, request: request))
        return try createResult.get()
    }

    func results(conversationId: String, messageId: String) async throws -> PollViewerResults {
        resultsCalls.append(PollCall(conversationId: conversationId, messageId: messageId))
        return try resultsResult.get()
    }

    func vote(conversationId: String, messageId: String, optionIds: [String]) async throws -> PollViewerResults {
        voteCalls.append(VoteCall(conversationId: conversationId, messageId: messageId, optionIds: optionIds))
        return try voteResult.get()
    }

    func retractVote(conversationId: String, messageId: String) async throws -> PollViewerResults {
        retractVoteCalls.append(PollCall(conversationId: conversationId, messageId: messageId))
        return try retractVoteResult.get()
    }

    func close(conversationId: String, messageId: String) async throws -> PollViewerResults {
        closeCalls.append(PollCall(conversationId: conversationId, messageId: messageId))
        return try closeResult.get()
    }
}
