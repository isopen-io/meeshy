import Foundation
import Testing
@testable import MeeshySDK

/// #12640 — les charges du sondage, miroir de `packages/shared/types/poll.ts`,
/// lues par les décodeurs que le SDK emploie (`MeeshyCoders`).
struct PollModelsTests {

    // MARK: - Décodage

    @Test func test_decode_openNamedPoll_readsEveryField() throws {
        let poll = try PollFixtures.viewer(PollFixtures.openNamed)

        #expect(poll.results.pollId == "p1")
        #expect(poll.results.messageId == "m1")
        #expect(poll.results.conversationId == "c1")
        #expect(poll.results.question == "Où dîne-t-on ?")
        #expect(poll.results.multipleChoice == false)
        #expect(poll.results.anonymous == false)
        #expect(poll.results.closesAt == PollFixtures.date("2026-12-10T18:00:00.000Z"))
        #expect(poll.results.closedAt == nil)
        #expect(poll.results.totalVoters == 3)
        #expect(poll.results.options.map(\.id) == ["o1", "o2", "o3"])
        #expect(poll.results.options.map(\.votes) == [2, 1, 0])
        #expect(poll.results.options[0].voterParticipantIds == ["pa", "pb"])
        #expect(poll.results.options[2].voterParticipantIds == [])
        #expect(poll.myOptionIds == ["o1"])
    }

    @Test func test_decode_anonymousPoll_hasNoVoterListButKeepsMyChoice() throws {
        let poll = try PollFixtures.viewer(PollFixtures.anonymousMultiple)

        #expect(poll.results.anonymous)
        #expect(poll.results.multipleChoice)
        #expect(poll.results.options.allSatisfy { $0.voterParticipantIds == nil })
        #expect(poll.myOptionIds == ["o1", "o2"])
    }

    @Test func test_decode_closedPoll_readsClosedAt() throws {
        let poll = try PollFixtures.viewer(PollFixtures.closed)

        #expect(poll.results.closedAt == PollFixtures.date("2026-12-04T09:30:00.000Z"))
        #expect(poll.results.isClosed(now: PollFixtures.date("2026-12-04T09:30:00.000Z")))
    }

    @Test func test_decode_broadcastWithoutMyOptionIds_readsAnEmptyChoice() throws {
        let poll = try PollFixtures.viewer(PollFixtures.broadcast)

        #expect(poll.myOptionIds == [])
        #expect(poll.results.totalVoters == 4)
    }

    @Test func test_decode_socketPreset_readsTheBroadcastAsPollResults() throws {
        let results = try MeeshyCoders.decoder(.socket).decode(PollResults.self, from: Data(PollFixtures.broadcast.utf8))

        #expect(results.pollId == "p1")
        #expect(results.closesAt == PollFixtures.date("2026-12-10T18:00:00.000Z"))
    }

    @Test func test_decode_unknownFields_areIgnored() throws {
        let json = #"""
        {"pollId":"p9","messageId":"m9","conversationId":"c9","question":"?","multipleChoice":false,"anonymous":true,
         "closesAt":null,"closedAt":null,"totalVoters":0,"quorum":5,
         "options":[{"id":"o1","text":"A","votes":0,"color":"#fff"},{"id":"o2","text":"B","votes":0}],
         "myOptionIds":[],"myRank":1}
        """#
        let poll = try PollFixtures.viewer(json)

        #expect(poll.results.options.count == 2)
    }

    @Test func test_decode_missingClosesAtAndClosedAtKeys_readNil() throws {
        let json = #"""
        {"pollId":"p9","messageId":"m9","conversationId":"c9","question":"?","multipleChoice":false,"anonymous":false,
         "totalVoters":0,"options":[]}
        """#
        let poll = try PollFixtures.viewer(json)

        #expect(poll.results.closesAt == nil)
        #expect(poll.results.closedAt == nil)
    }

    @Test func test_decode_creation_readsThePollEvenWhenTheMessageIsUnreadable() throws {
        let json = #"{"message":{"unexpected":true},"poll":\#(PollFixtures.openNamed)}"#
        let creation = try MeeshyCoders.decoder(.api).decode(PollCreation.self, from: Data(json.utf8))

        #expect(creation.message == nil)
        #expect(creation.poll.results.pollId == "p1")
    }

    @Test func test_decode_creation_readsTheMessage() throws {
        let message = #"{"id":"m1","conversationId":"c1","senderId":"pa","content":"Où dîne-t-on ?","messageType":"poll","createdAt":"2026-12-04T09:00:00.000Z"}"#
        let json = #"{"message":\#(message),"poll":\#(PollFixtures.openNamed)}"#
        let creation = try MeeshyCoders.decoder(.api).decode(PollCreation.self, from: Data(json.utf8))

        #expect(creation.message?.id == "m1")
    }

    // MARK: - Aller-retour

    @Test func test_roundTrip_viewerResults_keepsDecountsChoiceAndFlatShape() throws {
        let poll = try PollFixtures.viewer(PollFixtures.openNamed)
        let data = try MeeshyCoders.encoder(.api).encode(poll)
        let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])

        #expect(object["myOptionIds"] as? [String] == ["o1"])
        #expect(object["pollId"] as? String == "p1")
        #expect(object["results"] == nil)
        let decoded = try MeeshyCoders.decoder(.api).decode(PollViewerResults.self, from: data)
        #expect(decoded == poll)
    }

    @Test func test_roundTrip_anonymousOption_writesNoVoterKey() throws {
        let data = try MeeshyCoders.encoder(.api).encode(PollOptionResult(id: "o1", text: "A", votes: 1))
        let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])

        #expect(object.keys.sorted() == ["id", "text", "votes"])
    }

    // MARK: - Requêtes

    @Test func test_encode_createRequest_withoutOptionals_writesOnlyTheFourRequiredKeys() throws {
        let request = PollCreateRequest(question: "Q ?", options: ["A", "B"])
        let object = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])

        #expect(object.keys.sorted() == ["anonymous", "multipleChoice", "options", "question"])
        #expect(object["multipleChoice"] as? Bool == false)
        #expect(object["anonymous"] as? Bool == false)
    }

    @Test func test_encode_createRequest_writesClosesAtAsIsoDateTimeWhateverTheEncoder() throws {
        let request = PollCreateRequest(
            question: "Q ?", options: ["A", "B"], multipleChoice: true, anonymous: true,
            closesAt: PollFixtures.date("2026-12-10T18:00:00.000Z"), clientMessageId: "cid_1", originalLanguage: "fr"
        )
        let object = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])

        #expect(object["closesAt"] as? String == "2026-12-10T18:00:00.000Z")
        #expect(object["clientMessageId"] as? String == "cid_1")
        #expect(object["originalLanguage"] as? String == "fr")
        let decoded = try JSONDecoder().decode(PollCreateRequest.self, from: JSONEncoder().encode(request))
        #expect(decoded == request)
    }

    @Test func test_encode_voteRequest_writesOptionIds() throws {
        let object = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(PollVoteRequest(optionIds: ["o2"]))) as? [String: Any])

        #expect(object["optionIds"] as? [String] == ["o2"])
        #expect(object.count == 1)
    }

    // MARK: - Fermeture et parts

    @Test func test_isClosed_followsClosedAtThenTheDeadline() throws {
        let open = try PollFixtures.viewer(PollFixtures.openNamed).results

        #expect(!open.isClosed(now: PollFixtures.date("2026-12-10T17:59:59.000Z")))
        #expect(open.isClosed(now: PollFixtures.date("2026-12-10T18:00:00.000Z")))
        let withoutDeadline = try PollFixtures.viewer(PollFixtures.anonymousMultiple).results
        #expect(!withoutDeadline.isClosed(now: .distantFuture))
    }

    @Test func test_share_isTheRoundedPercentOfVoters() throws {
        let poll = try PollFixtures.viewer(PollFixtures.openNamed).results

        #expect(poll.options.map(poll.share(of:)) == [67, 33, 0])
        let unvoted = PollResults(pollId: "p", messageId: "m", conversationId: "c", question: "?", multipleChoice: false, anonymous: false, totalVoters: 0, options: [])
        #expect(unvoted.share(of: PollOptionResult(id: "o1", text: "A", votes: 0)) == 0)
    }

    // MARK: - Bornes et codes

    @Test func test_limits_mirrorTheGateway() {
        #expect(PollLimits.minOptions == 2)
        #expect(PollLimits.maxOptions == 10)
        #expect(PollLimits.questionMaxLength == 300)
        #expect(PollLimits.optionMaxLength == 100)
    }

    @Test func test_errorCodes_mirrorTheGateway() {
        #expect(Set(PollErrorCode.allCases.map(\.rawValue)) == [
            "POLL_E2EE_UNSUPPORTED", "POLL_NOT_FOUND", "POLL_CLOSED", "POLL_INVALID_CHOICE", "POLL_NOT_CREATOR", "POLL_CLOSES_AT_PAST",
        ])
    }
}
