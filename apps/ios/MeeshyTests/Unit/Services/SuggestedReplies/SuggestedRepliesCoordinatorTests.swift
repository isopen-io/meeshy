import Combine
import Foundation
import XCTest
@testable import Meeshy
import MeeshySDK

/// #22908, #22920 — le coordinateur des réponses suggérées : UNE liste par ancre, celle
/// du modèle s'il répond avant l'échéance, sinon le plancher, sinon rien ; et tout ce
/// qui l'interrompt (frappe, départ, nouvelle ancre, chiffrement) l'interrompt vraiment.
/// Les décisions passent par les VRAIES lois du SDK : le plancher attendu est celui du
/// catalogue, jamais une copie.

private enum Ids {
    static let peer = "64f0c0ffee0000000000b001"
    static let me = "64f0c0ffee0000000000b002"
    static let invitation = "64f0c0ffee0000000000a001"
    static let followUp = "64f0c0ffee0000000000a002"
    static let mine = "64f0c0ffee0000000000a003"
    static let blurred = "64f0c0ffee0000000000a004"
}

private let now: Int64 = 1_800_000_000_000
private let patience: TimeInterval = 2
private let quietPeriod: TimeInterval = 0.4
private let shortDeadline: Duration = .milliseconds(100)
private let longDeadline: Duration = .seconds(30)

private struct EngineFailure: Error {}

private enum ThreadItems {
    static func invitation(id: String = Ids.invitation, nature: SuggestedReplyNature = .ordinary, expiresAt: Int64? = nil) -> SuggestedReplyThreadItem {
        SuggestedReplyThreadItem(
            id: id,
            role: .other,
            speaker: Ids.peer,
            text: "Tu viens ce soir ?",
            language: "fr",
            nature: nature,
            expiresAt: expiresAt
        )
    }

    static func followUp() -> SuggestedReplyThreadItem {
        SuggestedReplyThreadItem(id: Ids.followUp, role: .other, speaker: Ids.peer, text: "Tu es dispo demain ?", language: "fr")
    }

    static func blurred() -> SuggestedReplyThreadItem {
        SuggestedReplyThreadItem(id: Ids.blurred, role: .other, speaker: Ids.peer, text: "Tu viens voir ma surprise ?", language: "fr", blurred: true)
    }

    static func mine() -> SuggestedReplyThreadItem {
        SuggestedReplyThreadItem(id: Ids.mine, role: .me, speaker: Ids.me, text: "Je regarde", language: "fr")
    }
}

private func makeInput(
    items: [SuggestedReplyThreadItem] = [ThreadItems.invitation()],
    witness: SuggestedReplyWitness = .empty,
    enabled: Bool = true,
    composerEmpty: Bool = true,
    anchorDisplayed: Bool = true
) -> SuggestedRepliesPlanInput {
    SuggestedRepliesPlanInput(
        items: items,
        witness: witness,
        now: now,
        readerLanguage: "fr",
        enabled: enabled,
        composerEmpty: composerEmpty,
        anchorDisplayed: anchorDisplayed,
        readOnly: false,
        isGroup: false
    )
}

private let modelCandidates = [
    SuggestedReplyCandidate(stance: "positive", text: "Oui, avec plaisir"),
    SuggestedReplyCandidate(stance: "neutral", text: "Je te redis"),
    SuggestedReplyCandidate(stance: "negative", text: "Pas cette fois"),
]

private let modelReplies = [
    SuggestedReply(stance: .positive, text: "Oui, avec plaisir"),
    SuggestedReply(stance: .neutral, text: "Je te redis"),
    SuggestedReply(stance: .negative, text: "Pas cette fois"),
]

private let otherModelCandidates = [
    SuggestedReplyCandidate(stance: "positive", text: "Bien sûr"),
    SuggestedReplyCandidate(stance: "neutral", text: "Peut-être"),
    SuggestedReplyCandidate(stance: "negative", text: "Une autre fois"),
]

@MainActor
final class SuggestedRepliesCoordinatorTests: XCTestCase {

    private func makeSUT(
        deadline: Duration = longDeadline,
        configure: (MockSuggestedReplyEngine) -> Void = { _ in }
    ) -> (sut: SuggestedRepliesCoordinator, engine: MockSuggestedReplyEngine) {
        let engine = MockSuggestedReplyEngine()
        configure(engine)
        return (SuggestedRepliesCoordinator(engine: engine, deadline: deadline), engine)
    }

    private var invitationFloor: [SuggestedReply] {
        SuggestedReplyPlanLaw.floorReplies(for: .invitation, language: "fr")
    }

    private func waitForReplies(
        _ sut: SuggestedRepliesCoordinator,
        toEqual expected: [SuggestedReply],
        file: StaticString = #filePath,
        line: UInt = #line
    ) async {
        let reached = expectation(description: "la liste attendue s'affiche")
        reached.assertForOverFulfill = false
        let watch = sut.$replies.sink { if $0 == expected { reached.fulfill() } }
        await fulfillment(of: [reached], timeout: patience)
        watch.cancel()
        XCTAssertEqual(sut.replies, expected, file: file, line: line)
    }

    private func assertRepliesStay(
        _ sut: SuggestedRepliesCoordinator,
        equalTo expected: [SuggestedReply],
        file: StaticString = #filePath,
        line: UInt = #line
    ) async {
        let changed = expectation(description: "la liste ne change pas")
        changed.isInverted = true
        let watch = sut.$replies.dropFirst().sink { if $0 != expected { changed.fulfill() } }
        await fulfillment(of: [changed], timeout: quietPeriod)
        watch.cancel()
        XCTAssertEqual(sut.replies, expected, file: file, line: line)
    }

    private func waitForSuggestCall(_ engine: MockSuggestedReplyEngine, count: Int) async {
        guard engine.suggestCallCount < count else { return }
        let called = expectation(description: "le moteur est sollicité")
        called.assertForOverFulfill = false
        engine.onSuggest = { [unowned engine] in if engine.suggestCallCount >= count { called.fulfill() } }
        await fulfillment(of: [called], timeout: patience)
        engine.onSuggest = nil
    }

    // MARK: - Ce qui s'affiche

    func test_update_floorPreconditionHolds_catalogServesThreeFrenchReplies() {
        XCTAssertEqual(invitationFloor.count, 3)
        XCTAssertNotEqual(invitationFloor, modelReplies)
    }

    func test_update_modelAnswersInTime_showsModelReplies() async {
        let (sut, engine) = makeSUT { $0.suggestResult = .success(modelCandidates) }

        sut.update(makeInput(), regime: "")

        await waitForReplies(sut, toEqual: modelReplies)
        XCTAssertEqual(engine.suggestCallCount, 1)
        XCTAssertEqual(engine.lastSuggestLanguage, "fr")
        XCTAssertEqual(engine.lastSuggestContext?.entries.last?.text, "Tu viens ce soir ?")
        XCTAssertEqual(engine.cancelPendingCallCount, 0)
    }

    func test_update_modelMissesDeadline_showsFloorAndInterruptsEngine() async {
        let (sut, engine) = makeSUT(deadline: shortDeadline) {
            $0.holdsResponse = true
            $0.suggestResult = .success(modelCandidates)
        }

        sut.update(makeInput(), regime: "")

        await waitForReplies(sut, toEqual: invitationFloor)
        XCTAssertEqual(engine.cancelPendingCallCount, 1)
        engine.release()
        await assertRepliesStay(sut, equalTo: invitationFloor)
    }

    func test_update_modelThrows_showsFloor() async {
        let (sut, _) = makeSUT { $0.suggestResult = .failure(EngineFailure()) }

        sut.update(makeInput(), regime: "")

        await waitForReplies(sut, toEqual: invitationFloor)
    }

    func test_update_modelOutputRejectedByLaw_showsFloor() async {
        let (sut, _) = makeSUT {
            $0.suggestResult = .success([
                SuggestedReplyCandidate(stance: "positive", text: "Rendez-vous à 20h"),
                SuggestedReplyCandidate(stance: "neutral", text: "Voir www.exemple.com"),
                SuggestedReplyCandidate(stance: "warm", text: "Oui"),
            ])
        }

        sut.update(makeInput(), regime: "")

        await waitForReplies(sut, toEqual: invitationFloor)
    }

    func test_update_engineUnavailable_showsFloorAtOnceWithoutAsking() {
        let (sut, engine) = makeSUT { $0.isAvailableResult = false }

        sut.update(makeInput(), regime: "")

        XCTAssertEqual(sut.replies, invitationFloor)
        XCTAssertEqual(engine.suggestCallCount, 0)
    }

    // MARK: - Une liste par ancre, une inférence à la fois

    func test_update_sameAnchorAfterTypingAndClearing_keepsTheSettledList() async {
        let (sut, engine) = makeSUT { $0.suggestResult = .success(modelCandidates) }
        sut.update(makeInput(), regime: "")
        await waitForReplies(sut, toEqual: modelReplies)
        engine.suggestResult = .success(otherModelCandidates)

        sut.update(makeInput(composerEmpty: false), regime: "")
        XCTAssertEqual(sut.replies, [])
        sut.update(makeInput(composerEmpty: true), regime: "")

        XCTAssertEqual(sut.replies, modelReplies)
        XCTAssertEqual(engine.suggestCallCount, 1)
    }

    func test_update_sameAnchorWhileScrolledAway_keepsTheSettledList() async {
        let (sut, engine) = makeSUT { $0.suggestResult = .success(modelCandidates) }
        sut.update(makeInput(), regime: "")
        await waitForReplies(sut, toEqual: modelReplies)

        sut.update(makeInput(anchorDisplayed: false), regime: "")
        XCTAssertEqual(sut.replies, [])
        sut.update(makeInput(), regime: "")

        XCTAssertEqual(sut.replies, modelReplies)
        XCTAssertEqual(engine.suggestCallCount, 1)
    }

    func test_update_repeatedWhileInferring_asksTheEngineOnce() async {
        let (sut, engine) = makeSUT { $0.holdsResponse = true }

        sut.update(makeInput(), regime: "")
        await waitForSuggestCall(engine, count: 1)
        sut.update(makeInput(), regime: "")
        sut.update(makeInput(), regime: "")

        XCTAssertEqual(engine.suggestCallCount, 1)
        XCTAssertEqual(engine.cancelPendingCallCount, 0)
        sut.cancel()
    }

    // MARK: - Ce qui interrompt

    func test_update_composerFillsWhileInferring_cancelsAndShowsNothing() async {
        let (sut, engine) = makeSUT {
            $0.holdsResponse = true
            $0.suggestResult = .success(modelCandidates)
        }
        sut.update(makeInput(), regime: "")
        await waitForSuggestCall(engine, count: 1)

        sut.update(makeInput(composerEmpty: false), regime: "")
        engine.release()

        XCTAssertEqual(engine.cancelPendingCallCount, 1)
        await assertRepliesStay(sut, equalTo: [])
    }

    func test_update_composerClearsAfterCancelledInference_asksAgain() async {
        let (sut, engine) = makeSUT {
            $0.holdsResponse = true
            $0.suggestResult = .success(modelCandidates)
        }
        sut.update(makeInput(), regime: "")
        await waitForSuggestCall(engine, count: 1)
        sut.update(makeInput(composerEmpty: false), regime: "")

        engine.release()
        sut.update(makeInput(), regime: "")

        await waitForReplies(sut, toEqual: modelReplies)
        XCTAssertEqual(engine.suggestCallCount, 2)
    }

    func test_cancel_whileInferring_interruptsEngineAndShowsNothing() async {
        let (sut, engine) = makeSUT {
            $0.holdsResponse = true
            $0.suggestResult = .success(modelCandidates)
        }
        sut.update(makeInput(), regime: "")
        await waitForSuggestCall(engine, count: 1)

        sut.cancel()
        engine.release()

        XCTAssertEqual(engine.cancelPendingCallCount, 1)
        await assertRepliesStay(sut, equalTo: [])
    }

    func test_update_newAnchorWhileInferring_cancelsAndAsksForTheNewOne() async {
        let (sut, engine) = makeSUT { $0.holdsResponse = true }
        sut.update(makeInput(), regime: "")
        await waitForSuggestCall(engine, count: 1)

        sut.update(makeInput(items: [ThreadItems.invitation(), ThreadItems.followUp()]), regime: "")
        await waitForSuggestCall(engine, count: 2)

        XCTAssertEqual(engine.cancelPendingCallCount, 1)
        XCTAssertEqual(engine.lastSuggestContext?.entries.last?.text, "Tu es dispo demain ?")
        sut.cancel()
    }

    func test_update_regimeChanges_dropsTheListAndAsksAgain() async {
        let (sut, engine) = makeSUT { $0.suggestResult = .success(modelCandidates) }
        sut.update(makeInput(), regime: "")
        await waitForReplies(sut, toEqual: modelReplies)
        engine.holdsResponse = true

        sut.update(makeInput(), regime: "e2ee")

        XCTAssertEqual(sut.replies, [])
        await waitForSuggestCall(engine, count: 2)
        sut.cancel()
    }

    // MARK: - Le silence

    func test_update_lastMessageIsMine_staysSilentWithoutAsking() async {
        let (sut, engine) = makeSUT { $0.suggestResult = .success(modelCandidates) }

        sut.update(makeInput(items: [ThreadItems.invitation(), ThreadItems.mine()]), regime: "")

        XCTAssertEqual(sut.replies, [])
        await assertRepliesStay(sut, equalTo: [])
        XCTAssertEqual(engine.suggestCallCount, 0)
    }

    func test_update_myReplyArrivesAfterTheList_clearsIt() async {
        let (sut, _) = makeSUT { $0.isAvailableResult = false }
        sut.update(makeInput(), regime: "")
        XCTAssertEqual(sut.replies, invitationFloor)

        sut.update(makeInput(items: [ThreadItems.invitation(), ThreadItems.mine()]), regime: "")

        XCTAssertEqual(sut.replies, [])
    }

    func test_update_disabled_staysSilentWithoutAsking() {
        let (sut, engine) = makeSUT { $0.suggestResult = .success(modelCandidates) }

        sut.update(makeInput(enabled: false), regime: "")

        XCTAssertEqual(sut.replies, [])
        XCTAssertEqual(engine.suggestCallCount, 0)
        XCTAssertEqual(engine.prewarmCallCount, 0)
    }

    func test_update_lastMessageBlurredAgain_dropsTheList() {
        let surprise = ThreadItems.blurred()
        let (sut, _) = makeSUT { $0.isAvailableResult = false }
        sut.update(makeInput(items: [surprise], witness: SuggestedReplyWitness(revealed: [Ids.blurred])), regime: "")
        XCTAssertFalse(sut.replies.isEmpty)

        sut.update(makeInput(items: [surprise], witness: .empty), regime: "")

        XCTAssertEqual(sut.replies, [])
    }

    func test_update_earlierProtectedMessageLeavesWitness_asksAgainWithoutIt() async {
        let items = [ThreadItems.blurred(), ThreadItems.followUp()]
        let (sut, engine) = makeSUT { $0.suggestResult = .success(modelCandidates) }
        sut.update(makeInput(items: items, witness: SuggestedReplyWitness(revealed: [Ids.blurred])), regime: "")
        await waitForReplies(sut, toEqual: modelReplies)
        XCTAssertEqual(engine.lastSuggestContext?.protectedIds, [Ids.blurred])

        sut.update(makeInput(items: items, witness: .empty), regime: "")

        await waitForSuggestCall(engine, count: 2)
        XCTAssertEqual(engine.lastSuggestContext?.protectedIds, [])
        XCTAssertEqual(engine.lastSuggestContext?.entries.map(\.text), ["Tu es dispo demain ?"])
    }

    func test_update_contextExpires_listDiesWithIt() async {
        let flame = ThreadItems.invitation(nature: .timedFlame, expiresAt: now + 150)
        let (sut, _) = makeSUT { $0.isAvailableResult = false }

        sut.update(makeInput(items: [flame], witness: SuggestedReplyWitness(displayed: [Ids.invitation])), regime: "")
        XCTAssertEqual(sut.replies, invitationFloor)

        await waitForReplies(sut, toEqual: [])
    }

    // MARK: - Le préchauffage

    func test_update_eligibleThreadWaitingForAReply_prewarmsOnce() {
        let (sut, engine) = makeSUT()

        sut.update(makeInput(items: [ThreadItems.invitation(), ThreadItems.mine()]), regime: "")
        sut.update(makeInput(items: [ThreadItems.invitation(), ThreadItems.mine()]), regime: "")

        XCTAssertEqual(engine.prewarmCallCount, 1)
        XCTAssertEqual(engine.lastPrewarmLanguage, "fr")
    }

    func test_update_engineUnavailable_neverPrewarms() {
        let (sut, engine) = makeSUT { $0.isAvailableResult = false }

        sut.update(makeInput(items: [ThreadItems.invitation(), ThreadItems.mine()]), regime: "")

        XCTAssertEqual(engine.prewarmCallCount, 0)
    }
}
