import XCTest
@testable import MeeshySDK

/// « Tu vas bien ? » et « Dispo pour un appel ? » (#25268) : les deux routes REST, leurs refus lus par code.
final class RelationCheckServiceTests: XCTestCase {

    private let askId = "0123456789abcdef0123456789abcdef"

    private func makeSUT() -> (service: RelationCheckService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (RelationCheckService(api: api), api)
    }

    private func rejection(_ statusCode: Int, code: String) -> MeeshyError {
        .rejected(APIRejection(statusCode: statusCode, code: code, message: "refus"))
    }

    // MARK: - Demander

    func test_ask_wellbeing_postsTheKind_andReturnsTheAsk() async {
        let (service, api) = makeSUT()
        api.stubWire("/relations/u1/check/ask",
                     json: #"{"success":true,"data":{"askId":"\#(askId)","kind":"wellbeing","askedAt":"2026-12-21T10:00:00.000Z"}}"#)

        let outcome = await service.ask(userId: "u1", kind: .wellbeing)

        XCTAssertEqual(api.lastRequest?.method, "POST")
        XCTAssertEqual(api.lastRequest?.rejectionPolicy, .structured)
        XCTAssertEqual(api.lastRequest?.bodyJSON?["kind"] as? String, "wellbeing")
        XCTAssertEqual(outcome, .asked(askId: askId, at: WireDate.date(from: "2026-12-21T10:00:00.000Z")!))
    }

    func test_ask_call_sendsTheCallKind() async {
        let (service, api) = makeSUT()
        api.stubWire("/relations/u1/check/ask", json: #"{"success":true,"data":{"askId":"\#(askId)","kind":"call"}}"#)

        _ = await service.ask(userId: "u1", kind: .call)

        XCTAssertEqual(api.lastRequest?.bodyJSON?["kind"] as? String, "call")
    }

    func test_ask_tooSoon_isReadByItsCode() async {
        let (service, api) = makeSUT()
        api.stubError("/relations/u1/check/ask", error: rejection(429, code: RelationCheckErrorCode.tooSoon))

        let outcome = await service.ask(userId: "u1", kind: .wellbeing)

        XCTAssertEqual(outcome, .tooSoon)
    }

    func test_ask_forbidden_isReadByItsCode() async {
        let (service, api) = makeSUT()
        api.stubError("/relations/u1/check/ask", error: rejection(403, code: RelationCheckErrorCode.forbidden))

        let outcome = await service.ask(userId: "u1", kind: .call)

        XCTAssertEqual(outcome, .forbidden)
    }

    func test_ask_routeNotServedYet_isUnavailable() async {
        let (service, api) = makeSUT()
        api.stubError("/relations/u1/check/ask", error: MeeshyError.server(statusCode: 404, message: "Not Found"))

        let outcome = await service.ask(userId: "u1", kind: .wellbeing)

        XCTAssertEqual(outcome, .unavailable)
    }

    func test_ask_offline_isOffline() async {
        let (service, api) = makeSUT()
        api.stubError("/relations/u1/check/ask", error: URLError(.notConnectedToInternet))

        let outcome = await service.ask(userId: "u1", kind: .wellbeing)

        XCTAssertEqual(outcome, .offline)
    }

    // MARK: - Répondre

    func test_answer_notNow_postsTheWireValue() async {
        let (service, api) = makeSUT()
        api.stubWire("/relations/checks/\(askId)/answer",
                     json: #"{"success":true,"data":{"kind":"call","answer":"not-now","answeredAt":"2026-12-21T10:05:00.000Z"}}"#)

        let outcome = await service.answer(askId: askId, answer: .notNow)

        XCTAssertEqual(api.lastRequest?.rejectionPolicy, .structured)
        XCTAssertEqual(api.lastRequest?.bodyJSON?["answer"] as? String, "not-now")
        XCTAssertEqual(outcome, .answered(at: WireDate.date(from: "2026-12-21T10:05:00.000Z")!))
    }

    func test_answer_gone_isReadByItsCode() async {
        let (service, api) = makeSUT()
        api.stubError("/relations/checks/\(askId)/answer", error: rejection(410, code: RelationCheckErrorCode.gone))

        let outcome = await service.answer(askId: askId, answer: .fine)

        XCTAssertEqual(outcome, .gone)
    }

    func test_answer_wrongKind_isInvalid() async {
        let (service, api) = makeSUT()
        api.stubError("/relations/checks/\(askId)/answer", error: rejection(400, code: RelationCheckErrorCode.invalid))

        let outcome = await service.answer(askId: askId, answer: .fine)

        XCTAssertEqual(outcome, .invalid)
    }

    // MARK: - Contrat

    func test_kind_readsItsAskNotificationType() {
        XCTAssertEqual(RelationCheckKind.asked(byNotificationType: "wellbeing_ask"), .wellbeing)
        XCTAssertEqual(RelationCheckKind.asked(byNotificationType: "call_ask"), .call)
        XCTAssertNil(RelationCheckKind.asked(byNotificationType: "call_ask_answered"))
    }

    func test_kind_admitsOnlyItsOwnAnswers() {
        XCTAssertEqual(RelationCheckKind.wellbeing.answers, [.fine])
        XCTAssertEqual(RelationCheckKind.call.answers, [.available, .notNow])
    }
}
