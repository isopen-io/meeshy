import Combine
import XCTest
@testable import MeeshySDK

private final class LocationAskRegistrar: SocketEventRegistering {
    private var receivers: [String: ([Any]) -> Void] = [:]

    func listen(_ event: String, _ receive: @escaping ([Any]) -> Void) {
        receivers[event] = receive
    }

    func deliver(_ event: String, _ payload: [String: Any]) {
        receivers[event]?([payload])
    }
}

/// « Tu es où ? » (#23175) : les routes REST, leurs refus lus par code, les accusés de la socket, et les deux
/// événements entrants livrés sur leurs flux typés.
final class LocationAskServiceTests: XCTestCase {

    private let askId = "0123456789abcdef0123456789abcdef"

    private func makeSUT() -> (service: LocationAskService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (LocationAskService(api: api), api)
    }

    private func rejection(_ statusCode: Int, code: String) -> MeeshyError {
        .rejected(APIRejection(statusCode: statusCode, code: code, message: "refus"))
    }

    private func position() -> LocationAskPosition {
        LocationAskPosition(latitude: 48.8566, longitude: 2.3522, accuracy: 6,
                            measuredAt: Date(timeIntervalSince1970: 1_800_000_000))!
    }

    // MARK: - Demander

    func test_ask_withOwn_postsTheExactPosition_andReturnsTheAsk() async {
        let (service, api) = makeSUT()
        api.stubWire("/relations/u1/location/ask",
                     json: #"{"success":true,"data":{"askId":"\#(askId)","askedAt":"2026-12-10T10:00:00.000Z"}}"#)

        let outcome = await service.ask(userId: "u1", own: position())

        XCTAssertEqual(api.lastRequest?.method, "POST")
        XCTAssertEqual(api.lastRequest?.rejectionPolicy, .structured)
        let own = api.lastRequest?.bodyJSON?["own"] as? [String: Any]
        XCTAssertEqual(own?["latitude"] as? Double, 48.8566)
        XCTAssertEqual(outcome, .asked(askId: askId, at: WireDate.date(from: "2026-12-10T10:00:00.000Z")!))
    }

    func test_ask_withoutOwn_sendsAnEmptyBody() async {
        let (service, api) = makeSUT()
        api.stubWire("/relations/u1/location/ask", json: #"{"success":true,"data":{"askId":"\#(askId)"}}"#)

        _ = await service.ask(userId: "u1", own: nil)

        XCTAssertEqual(api.lastRequest?.bodyJSON?.isEmpty, true, "sans position, la demande part sans elle")
    }

    func test_ask_tooSoon_isReadByItsCode() async {
        let (service, api) = makeSUT()
        api.stubError("/relations/u1/location/ask", error: rejection(429, code: LocationAskErrorCode.tooSoon))

        let outcome = await service.ask(userId: "u1", own: nil)

        XCTAssertEqual(outcome, .tooSoon)
    }

    func test_ask_routeNotServedYet_isUnavailable() async {
        let (service, api) = makeSUT()
        api.stubError("/relations/u1/location/ask", error: MeeshyError.server(statusCode: 404, message: "Not Found"))

        let outcome = await service.ask(userId: "u1", own: nil)

        XCTAssertEqual(outcome, .unavailable)
    }

    func test_ask_offline_isOffline() async {
        let (service, api) = makeSUT()
        api.stubError("/relations/u1/location/ask", error: URLError(.notConnectedToInternet))

        let outcome = await service.ask(userId: "u1", own: nil)

        XCTAssertEqual(outcome, .offline)
    }

    // MARK: - Répondre

    func test_answer_yes_postsThePosition() async {
        let (service, api) = makeSUT()
        api.stubWire("/relations/location/asks/\(askId)/answer",
                     json: #"{"success":true,"data":{"answeredAt":"2026-12-10T10:01:00.000Z"}}"#)

        let outcome = await service.answerAsk(askId: askId, answer: .yes, position: position())

        XCTAssertEqual(api.lastRequest?.bodyJSON?["answer"] as? String, "yes")
        XCTAssertNotNil(api.lastRequest?.bodyJSON?["position"])
        XCTAssertEqual(outcome, .answered(at: WireDate.date(from: "2026-12-10T10:01:00.000Z")!))
    }

    func test_answer_no_neverCarriesAPosition() async {
        let (service, api) = makeSUT()
        api.stubWire("/relations/location/asks/\(askId)/answer", json: #"{"success":true,"data":{}}"#)

        _ = await service.answerAsk(askId: askId, answer: .no, position: position())

        XCTAssertEqual(api.lastRequest?.bodyJSON?["answer"] as? String, "no")
        XCTAssertNil(api.lastRequest?.bodyJSON?["position"])
    }

    func test_answer_gone_isReadByItsCode() async {
        let (service, api) = makeSUT()
        api.stubError("/relations/location/asks/\(askId)/answer", error: rejection(410, code: LocationAskErrorCode.askGone))

        let outcome = await service.answerAsk(askId: askId, answer: .no, position: nil)

        XCTAssertEqual(outcome, .gone)
    }

    // MARK: - Retirer

    func test_withdrawKnown_deletesMyLastKnownPositionAtHisPlace() async {
        let (service, api) = makeSUT()
        api.stubWire("/relations/u1/location/known", json: #"{"success":true,"data":{"withdrawn":true}}"#)

        let outcome = await service.withdrawKnown(userId: "u1")

        XCTAssertEqual(api.lastRequest?.method, "DELETE")
        XCTAssertEqual(api.lastRequest?.endpoint, "/relations/u1/location/known")
        XCTAssertEqual(outcome, .withdrawn)
    }

    func test_withdrawKnown_failure_isFailed() async {
        let (service, api) = makeSUT()
        api.stubError("/relations/u1/location/known", error: MeeshyError.server(statusCode: 500, message: "boom"))

        let outcome = await service.withdrawKnown(userId: "u1")

        XCTAssertEqual(outcome, .failed)
    }

    // MARK: - Les accusés de la socket

    func test_socketAck_timeout_fallsBackToREST() {
        XCTAssertNil(LocationAskSocketSender.askOutcome(.timedOut))
        XCTAssertNil(LocationAskSocketSender.answerOutcome(.timedOut))
    }

    func test_socketAck_refusals_areReadByTheirCode() {
        let tooSoon = SocketAckRefusal(response: ["success": false, "code": LocationAskErrorCode.tooSoon])
        let gone = SocketAckRefusal(response: ["success": false, "code": LocationAskErrorCode.askGone])

        XCTAssertEqual(LocationAskSocketSender.askOutcome(.refused(tooSoon)), .tooSoon)
        XCTAssertEqual(LocationAskSocketSender.answerOutcome(.refused(gone)), .gone)
    }

    // MARK: - Les événements entrants

    func test_wireNames_areTheContractOnes() {
        XCTAssertEqual(SocketEvent.locationAsk.rawValue, "location:ask")
        XCTAssertEqual(SocketEvent.locationAsked.rawValue, "location:asked")
        XCTAssertEqual(SocketEvent.locationAskAnswer.rawValue, "location:ask-answer")
        XCTAssertEqual(SocketEvent.locationAskAnswered.rawValue, "location:ask-answered")
    }

    func test_asked_reachesItsTypedStream() async {
        let registrar = LocationAskRegistrar()
        registrar.install(MessageSocketRoutes.all(for: .shared))
        let published = expectation(description: "location:asked")
        let subscription = LocationAskEvents.asked.sink { if $0.askId == self.askId { published.fulfill() } }

        registrar.deliver("location:asked", [
            "askId": askId, "askedAt": "2026-12-10T10:00:00.000Z",
            "asker": ["id": "aaaaaaaaaaaaaaaaaaaaaaaa", "username": "mina"]
        ])

        await fulfillment(of: [published], timeout: 2)
        subscription.cancel()
    }

    func test_answered_reachesItsTypedStream() async {
        let registrar = LocationAskRegistrar()
        registrar.install(MessageSocketRoutes.all(for: .shared))
        let published = expectation(description: "location:ask-answered")
        let subscription = LocationAskEvents.answered.sink { if $0.userId == "kofi" { published.fulfill() } }

        registrar.deliver("location:ask-answered", ["askId": askId, "userId": "kofi", "answer": "no"])

        await fulfillment(of: [published], timeout: 2)
        subscription.cancel()
    }
}
