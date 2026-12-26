import XCTest
import MeeshySDK
@testable import Meeshy

/// La feuille « Nouveau sondage » (#12640) : ce qui part, ce qui ne part pas,
/// et ce qui se dit quand la passerelle refuse.
@MainActor
final class PollComposeViewModelTests: XCTestCase {

    private static let clientMessageId = "cid_00000000-0000-4000-8000-000000000001"

    private func makeCreation() -> PollCreation {
        let results = PollResults(
            pollId: "poll-1", messageId: "message-1", conversationId: "conversation-1",
            question: "Où dîner ?", multipleChoice: false, anonymous: false, totalVoters: 0,
            options: [
                PollOptionResult(id: "a", text: "Pizza", votes: 0),
                PollOptionResult(id: "b", text: "Sushi", votes: 0),
            ]
        )
        return PollCreation(message: nil, poll: PollViewerResults(results: results))
    }

    private func makeService(_ result: Result<PollCreation, Error>? = nil) -> MockPollService {
        let service = MockPollService()
        service.createResult = result ?? .success(makeCreation())
        return service
    }

    private func makeSUT(
        service: MockPollService,
        mayCreate: Bool = true,
        question: String = "",
        options: [String] = []
    ) -> PollComposeViewModel {
        let sut = PollComposeViewModel(
            conversationId: "conversation-1",
            originalLanguage: "fr",
            service: service,
            clientMessageId: Self.clientMessageId,
            mayCreate: { mayCreate }
        )
        sut.question = question
        fill(sut, with: options)
        return sut
    }

    private func fill(_ sut: PollComposeViewModel, with options: [String]) {
        for index in options.indices {
            if index >= sut.options.count { sut.addOption() }
            sut.setOptionText(options[index], id: sut.options[index].id)
        }
    }

    private func rejection(_ code: PollErrorCode, status: Int = 409) -> Error {
        MeeshyError.rejected(APIRejection(statusCode: status, code: code.rawValue, message: "refus"))
    }

    // MARK: - Le brouillon

    func test_init_startsWithTwoEmptyOptions() {
        let sut = makeSUT(service: makeService())
        XCTAssertEqual(sut.options.map(\.text), ["", ""])
        XCTAssertFalse(sut.canSend)
        XCTAssertNil(sut.notice)
        XCTAssertNil(sut.failure)
    }

    /// La croix du panneau effaçait le sondage commencé (#26178).
    func test_draft_pageClosedThenReopened_isTheSameDraftInTheLanguageOfTheMoment() {
        let keeper = PollDraftKeeper()
        let first = keeper.draft(originalLanguage: "fr") { makeSUT(service: makeService()) }
        first.question = "Où dîner ?"

        let reopened = keeper.draft(originalLanguage: "es") { makeSUT(service: makeService()) }

        XCTAssertEqual(reopened.question, "Où dîner ?")
        XCTAssertEqual(reopened.request.originalLanguage, "es")
    }

    func test_draft_sentThenReopened_startsEmpty() {
        let keeper = PollDraftKeeper()
        let sent = keeper.draft(originalLanguage: "fr") { makeSUT(service: makeService(), question: "Où dîner ?") }

        keeper.clear(sent)

        XCTAssertEqual(keeper.draft(originalLanguage: "fr") { makeSUT(service: makeService()) }.question, "")
    }

    func test_canSend_questionAndTwoOptions_isTrue() {
        let sut = makeSUT(service: makeService(), question: "Où dîner ?", options: ["Pizza", "Sushi"])
        XCTAssertTrue(sut.canSend)
    }

    func test_canSend_blankQuestion_isFalse() {
        let sut = makeSUT(service: makeService(), question: "   ", options: ["Pizza", "Sushi"])
        XCTAssertFalse(sut.canSend)
    }

    /// Une option vide ne compte pas : il en faut deux qui disent quelque chose.
    func test_canSend_singleFilledOption_isFalse() {
        let sut = makeSUT(service: makeService(), question: "Où dîner ?", options: ["Pizza", "  "])
        XCTAssertFalse(sut.canSend)
        XCTAssertNil(sut.notice)
    }

    func test_canSend_emptyRowBesideTwoFilledOptions_isTrue() {
        let sut = makeSUT(service: makeService(), question: "Où dîner ?", options: ["Pizza", "", "Sushi"])
        XCTAssertTrue(sut.canSend)
    }

    func test_notice_duplicateOptionIgnoringCase_saysDuplicate() {
        let sut = makeSUT(service: makeService(), question: "Où dîner ?", options: ["Pizza", "pizza "])
        XCTAssertFalse(sut.canSend)
        XCTAssertEqual(sut.notice, .duplicateOption)
    }

    func test_notice_questionOverLimit_saysQuestionTooLong() {
        let long = String(repeating: "a", count: PollLimits.questionMaxLength + 1)
        let sut = makeSUT(service: makeService(), question: long, options: ["Pizza", "Sushi"])
        XCTAssertFalse(sut.canSend)
        XCTAssertEqual(sut.notice, .questionTooLong)
    }

    func test_notice_optionOverLimit_saysOptionTooLong() {
        let long = String(repeating: "a", count: PollLimits.optionMaxLength + 1)
        let sut = makeSUT(service: makeService(), question: "Où dîner ?", options: ["Pizza", long])
        XCTAssertFalse(sut.canSend)
        XCTAssertEqual(sut.notice, .optionTooLong)
    }

    func test_canSend_questionAtLimit_isTrue() {
        let atLimit = String(repeating: "a", count: PollLimits.questionMaxLength)
        let sut = makeSUT(service: makeService(), question: atLimit, options: ["Pizza", "Sushi"])
        XCTAssertTrue(sut.canSend)
    }

    // MARK: - Les lignes d'option, dans les bornes

    func test_addOption_belowMaximum_appendsAnEmptyRow() {
        let sut = makeSUT(service: makeService())
        sut.addOption()
        XCTAssertEqual(sut.options.map(\.text), ["", "", ""])
    }

    func test_addOption_atMaximum_doesNothing() {
        let sut = makeSUT(service: makeService())
        for _ in 0..<PollLimits.maxOptions { sut.addOption() }
        XCTAssertEqual(sut.options.count, PollLimits.maxOptions)
        XCTAssertFalse(sut.canAddOption)
    }

    func test_removeOption_atMinimum_doesNothing() {
        let sut = makeSUT(service: makeService(), options: ["Pizza", "Sushi"])
        XCTAssertFalse(sut.canRemoveOption)
        sut.removeOption(id: sut.options[0].id)
        XCTAssertEqual(sut.options.map(\.text), ["Pizza", "Sushi"])
    }

    func test_removeOption_aboveMinimum_removesThatRowOnly() {
        let sut = makeSUT(service: makeService(), options: ["Pizza", "Sushi", "Tacos"])
        let kept = [sut.options[0].id, sut.options[2].id]
        sut.removeOption(id: sut.options[1].id)
        XCTAssertEqual(sut.options.map(\.text), ["Pizza", "Tacos"])
        XCTAssertEqual(sut.options.map(\.id), kept)
    }

    func test_setOptionText_unknownRow_changesNothing() {
        let sut = makeSUT(service: makeService(), options: ["Pizza", "Sushi"])
        sut.setOptionText("Tacos", id: UUID())
        XCTAssertEqual(sut.options.map(\.text), ["Pizza", "Sushi"])
    }

    // MARK: - L'envoi

    func test_send_validDraft_createsTheCleanedPoll() async {
        let service = makeService()
        let sut = makeSUT(service: service, question: "  Où dîner ?  ", options: [" Pizza ", "", "Sushi"])
        sut.multipleChoice = true
        sut.anonymous = true

        let sent = await sut.send()

        XCTAssertTrue(sent)
        XCTAssertEqual(service.createCalls, [
            MockPollService.CreateCall(
                conversationId: "conversation-1",
                request: PollCreateRequest(
                    question: "Où dîner ?", options: ["Pizza", "Sushi"],
                    multipleChoice: true, anonymous: true,
                    clientMessageId: Self.clientMessageId, originalLanguage: "fr"
                )
            ),
        ])
        XCTAssertNil(sut.failure)
        XCTAssertFalse(sut.isSending)
    }

    func test_send_defaultDraft_isSingleChoiceAndNamed() async {
        let service = makeService()
        let sut = makeSUT(service: service, question: "Où dîner ?", options: ["Pizza", "Sushi"])

        _ = await sut.send()

        XCTAssertEqual(service.createCalls.first?.request.multipleChoice, false)
        XCTAssertEqual(service.createCalls.first?.request.anonymous, false)
    }

    /// Envoyer un sondage retire l'offre de tout traduire (#26427) : le fil l'apprend quand il est parti, jamais avant.
    func test_send_tellsTheThread_onlyOnceThePollHasLeft() async {
        let cases: [(Result<PollCreation, Error>, Int)] = [(.success(makeCreation()), 1), (.failure(rejection(.e2eeUnsupported)), 0)]
        for (result, expected) in cases {
            var told = 0
            let sut = PollComposeViewModel(
                conversationId: "conversation-1", originalLanguage: "fr", service: makeService(result), mayCreate: { true },
                onSent: { told += 1 })
            sut.question = "Où dîner ?"
            fill(sut, with: ["Pizza", "Sushi"])

            _ = await sut.send()

            XCTAssertEqual(told, expected)
        }
    }

    func test_send_invalidDraft_neverReachesTheService() async {
        let service = makeService()
        let sut = makeSUT(service: service, question: "Où dîner ?", options: ["Pizza"])

        let sent = await sut.send()

        XCTAssertFalse(sent)
        XCTAssertEqual(service.createCallCount, 0)
    }

    /// La question ne part JAMAIS en clair vers une conversation chiffrée de
    /// bout en bout : le refus est local, la passerelle n'est pas appelée.
    func test_send_endToEndConversation_neverReachesTheService() async {
        let service = makeService()
        let sut = makeSUT(service: service, mayCreate: false, question: "Où dîner ?", options: ["Pizza", "Sushi"])

        let sent = await sut.send()

        XCTAssertFalse(sent)
        XCTAssertEqual(service.createCallCount, 0)
        XCTAssertEqual(sut.failure, .endToEnd)
    }

    func test_send_gatewayEndToEndRefusal_saysEndToEnd() async {
        let service = makeService(.failure(rejection(.e2eeUnsupported)))
        let sut = makeSUT(service: service, question: "Où dîner ?", options: ["Pizza", "Sushi"])

        let sent = await sut.send()

        XCTAssertFalse(sent)
        XCTAssertEqual(sut.failure, .endToEnd)
    }

    func test_send_networkFailure_saysOfflineAndKeepsTheDraft() async {
        let service = makeService(.failure(MeeshyError.network(.noConnection)))
        let sut = makeSUT(service: service, question: "Où dîner ?", options: ["Pizza", "Sushi"])

        let sent = await sut.send()

        XCTAssertFalse(sent)
        XCTAssertEqual(sut.failure, .offline)
        XCTAssertEqual(sut.question, "Où dîner ?")
        XCTAssertEqual(sut.options.map(\.text), ["Pizza", "Sushi"])
        XCTAssertFalse(sut.isSending)
        XCTAssertTrue(sut.canSend)
    }

    func test_send_urlError_saysOffline() async {
        let service = makeService(.failure(URLError(.notConnectedToInternet)))
        let sut = makeSUT(service: service, question: "Où dîner ?", options: ["Pizza", "Sushi"])

        _ = await sut.send()

        XCTAssertEqual(sut.failure, .offline)
    }

    func test_send_otherGatewayRefusal_saysRefused() async {
        let service = makeService(.failure(rejection(.closesAtPast, status: 400)))
        let sut = makeSUT(service: service, question: "Où dîner ?", options: ["Pizza", "Sushi"])

        _ = await sut.send()

        XCTAssertEqual(sut.failure, .refused)
    }

    func test_send_serverError_saysRefused() async {
        let service = makeService(.failure(MeeshyError.server(statusCode: 500, message: "panne")))
        let sut = makeSUT(service: service, question: "Où dîner ?", options: ["Pizza", "Sushi"])

        _ = await sut.send()

        XCTAssertEqual(sut.failure, .refused)
    }

    /// Un second essai rejoue le MÊME identifiant d'envoi : la passerelle rend
    /// le même sondage au lieu d'en créer deux.
    func test_send_retryAfterFailure_replaysTheSameClientMessageId() async {
        let service = makeService(.failure(MeeshyError.network(.timeout)))
        let sut = makeSUT(service: service, question: "Où dîner ?", options: ["Pizza", "Sushi"])
        _ = await sut.send()
        service.createResult = .success(makeCreation())

        let sent = await sut.send()

        XCTAssertTrue(sent)
        XCTAssertEqual(service.createCalls.map(\.request.clientMessageId), [Self.clientMessageId, Self.clientMessageId])
        XCTAssertNil(sut.failure)
    }

    func test_init_withoutClientMessageId_drawsAGatewayShapedOne() async {
        let service = makeService()
        let sut = PollComposeViewModel(conversationId: "conversation-1", originalLanguage: nil, service: service, mayCreate: { true })
        sut.question = "Où dîner ?"
        fill(sut, with: ["Pizza", "Sushi"])

        _ = await sut.send()

        let drawn = service.createCalls.first?.request.clientMessageId
        XCTAssertEqual(drawn.map(ClientMessageId.isValid), true)
        XCTAssertNil(service.createCalls.first?.request.originalLanguage)
    }
}
