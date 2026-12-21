import Foundation
import Testing
@testable import MeeshySDK

/// #12640 — le choix du lecteur et les décomptes qu'il attend avant la réponse,
/// miroir de `toggleChoice` / `withMyChoice` (web) et `admitPollChoice` (passerelle).
struct PollOptimisticVoteTests {

    private func single() throws -> PollViewerResults { try PollFixtures.viewer(PollFixtures.openNamed) }
    private func multiple() throws -> PollViewerResults { try PollFixtures.viewer(PollFixtures.anonymousMultiple) }

    // MARK: - Le toucher

    @Test func test_toggling_singleChoice_replacesThenRetracts() {
        #expect(PollChoice.toggling("o2", in: ["o1"], multipleChoice: false) == ["o2"])
        #expect(PollChoice.toggling("o1", in: ["o1"], multipleChoice: false) == [])
        #expect(PollChoice.toggling("o1", in: [], multipleChoice: false) == ["o1"])
    }

    @Test func test_toggling_multipleChoice_checksAndUnchecks() {
        #expect(PollChoice.toggling("o3", in: ["o1", "o2"], multipleChoice: true) == ["o1", "o2", "o3"])
        #expect(PollChoice.toggling("o1", in: ["o1", "o2"], multipleChoice: true) == ["o2"])
    }

    // MARK: - L'admission

    @Test func test_admitted_ordersTheChoiceLikeTheOptions() throws {
        let many = try multiple().results

        #expect(PollChoice.admitted(["o3", "o1"], in: many) == ["o1", "o3"])
    }

    @Test func test_admitted_refusesEmptyUnknownDuplicateAndSeveralOnASingleChoice() throws {
        let one = try single().results
        let many = try multiple().results

        #expect(PollChoice.admitted([], in: many) == nil)
        #expect(PollChoice.admitted(["o9"], in: many) == nil)
        #expect(PollChoice.admitted(["o1", "o1"], in: many) == nil)
        #expect(PollChoice.admitted(["o1", "o2"], in: one) == nil)
        #expect(PollChoice.admitted(["o2"], in: one) == ["o2"])
    }

    // MARK: - Le vote optimiste, choix unique

    @Test func test_withMyChoice_singleChoice_movesTheVoiceAndKeepsTheVoterCount() throws {
        let voted = try single().withMyChoice(["o2"])

        #expect(voted.results.options.map(\.votes) == [1, 2, 0])
        #expect(voted.results.totalVoters == 3)
        #expect(voted.myOptionIds == ["o2"])
    }

    @Test func test_withMyChoice_emptyChoice_retractsTheVoiceAndTheVoter() throws {
        let retracted = try single().withMyChoice([])

        #expect(retracted.results.options.map(\.votes) == [1, 1, 0])
        #expect(retracted.results.totalVoters == 2)
        #expect(retracted.myOptionIds == [])
    }

    @Test func test_withMyChoice_firstVote_addsAVoter() throws {
        let fresh = try single().withMyChoice([])
        let voted = fresh.withMyChoice(["o3"])

        #expect(voted.results.options.map(\.votes) == [1, 1, 1])
        #expect(voted.results.totalVoters == 3)
    }

    @Test func test_withMyChoice_sameChoice_changesNothing() throws {
        let poll = try single()

        #expect(poll.withMyChoice(["o1"]) == poll)
    }

    // MARK: - Le vote optimiste, choix multiple

    @Test func test_withMyChoice_multipleChoice_countsEachOptionOnceAndTheVoterOnce() throws {
        let voted = try multiple().withMyChoice(["o3", "o2"])

        #expect(voted.results.options.map(\.votes) == [1, 1, 1])
        #expect(voted.results.totalVoters == 2)
        #expect(voted.myOptionIds == ["o2", "o3"])
    }

    // MARK: - Réversible, borné, stable

    @Test func test_withMyChoice_isReversible() throws {
        let one = try single()
        let many = try multiple()

        #expect(one.withMyChoice(["o3"]).withMyChoice(one.myOptionIds) == one)
        #expect(one.withMyChoice([]).withMyChoice(one.myOptionIds) == one)
        #expect(many.withMyChoice(["o3"]).withMyChoice(many.myOptionIds) == many)
        #expect(many.withMyChoice([]).withMyChoice(many.myOptionIds) == many)
    }

    @Test func test_withMyChoice_unknownOption_isIgnored() throws {
        let poll = try single()

        #expect(poll.withMyChoice(["o1", "o9"]) == poll)
        #expect(poll.withMyChoice(["o9"]) == poll.withMyChoice([]))
    }

    @Test func test_withMyChoice_neverGoesBelowZero() throws {
        let stale = PollViewerResults(
            results: PollResults(
                pollId: "p", messageId: "m", conversationId: "c", question: "?", multipleChoice: false, anonymous: true,
                totalVoters: 0, options: [PollOptionResult(id: "o1", text: "A", votes: 0), PollOptionResult(id: "o2", text: "B", votes: 0)]
            ),
            myOptionIds: ["o1"]
        )
        let retracted = stale.withMyChoice([])

        #expect(retracted.results.options.map(\.votes) == [0, 0])
        #expect(retracted.results.totalVoters == 0)
    }

    @Test func test_withMyChoice_leavesTheVoterListsAndTheRestUntouched() throws {
        let poll = try single()
        let voted = poll.withMyChoice(["o2"])

        #expect(voted.results.options.map(\.voterParticipantIds) == poll.results.options.map(\.voterParticipantIds))
        #expect(voted.results.question == poll.results.question)
        #expect(voted.results.closesAt == poll.results.closesAt)
    }

    // MARK: - Le temps réel

    @Test func test_receiving_takesThePushedCountsAndKeepsMyChoice() throws {
        let poll = try single()
        let pushed = try MeeshyCoders.decoder(.socket).decode(PollResults.self, from: Data(PollFixtures.broadcast.utf8))
        let received = poll.receiving(pushed)

        #expect(received.results == pushed)
        #expect(received.myOptionIds == ["o1"])
    }

    @Test func test_receiving_anotherPoll_isIgnored() throws {
        let poll = try single()
        let other = try multiple().results

        #expect(poll.receiving(other) == poll)
    }
}
