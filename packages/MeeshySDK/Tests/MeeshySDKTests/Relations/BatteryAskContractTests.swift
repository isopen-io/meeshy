import XCTest
@testable import MeeshySDK

/// « Tu as la charge ? » : le contrat lu comme la passerelle le sert (`packages/shared/types/battery.ts`, bas du
/// fichier), la notification `device_battery_ask` lue comme l'événement, et les routes REST lues par leurs codes.
final class BatteryAskContractTests: XCTestCase {

    private let askId = "0123456789abcdef0123456789abcdef"

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    // MARK: - battery:asked

    func test_asked_decodesTheAskerAndHisBattery() throws {
        let event = try decode(BatteryAsked.self, """
        {"askId":"\(askId)","askedAt":"2026-12-06T10:00:00.000Z",
         "asker":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","username":"jacques","displayName":"Jacques","avatar":null},
         "askerBattery":{"level":42,"charging":true,"measuredAt":"2026-12-06T09:59:00.000Z"}}
        """)

        XCTAssertEqual(event.askId, askId)
        XCTAssertEqual(event.asker.name, "Jacques")
        XCTAssertNil(event.asker.avatar)
        XCTAssertEqual(event.askerBattery?.level, 42)
        XCTAssertEqual(event.askerBattery?.charging, true)
    }

    func test_asked_withNullBattery_staysReadable() throws {
        let event = try decode(BatteryAsked.self, """
        {"askId":"\(askId)","askedAt":"2026-12-06T10:00:00.000Z",
         "asker":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","username":"jacques","displayName":null,"avatar":"https://x/a.png"},
         "askerBattery":null,"unknownField":true}
        """)

        XCTAssertNil(event.askerBattery)
        XCTAssertEqual(event.asker.name, "jacques")
    }

    func test_asked_withUnreadableBattery_keepsTheAsk() throws {
        let event = try decode(BatteryAsked.self, """
        {"askId":"\(askId)","askedAt":"2026-12-06T10:00:00.000Z",
         "asker":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","username":"jacques"},"askerBattery":{"level":"x"}}
        """)

        XCTAssertNil(event.askerBattery)
    }

    // MARK: - La ligne de la liste des notifications

    private func listRow(metadata: String, actor: String = #"{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","username":"jacques","displayName":"Jacques","avatar":"https://x/a.png"}"#,
                         type: String = "device_battery_ask") throws -> APINotification {
        try decode(APINotification.self, """
        {"id":"n1","userId":"me","type":"\(type)","priority":"high","title":"Jacques demande si tu as la charge",
         "content":"Réponds oui ou non","actor":\(actor),"context":{},
         "metadata":\(metadata),
         "state":{"isRead":false,"readAt":null,"createdAt":"2026-12-06T10:00:00.000Z","expiresAt":"2026-12-06T10:15:00.000Z"}}
        """)
    }

    func test_listRow_decodesTheAsk_theAskerAndHisBattery() throws {
        let row = try listRow(metadata: """
        {"action":"view_profile","userId":"aaaaaaaaaaaaaaaaaaaaaaaa","batteryKind":"ask","askId":"\(askId)","level":42,"charging":true}
        """)

        let ask = try XCTUnwrap(BatteryAsked(notification: row))

        XCTAssertEqual(ask.askId, askId)
        XCTAssertEqual(ask.asker.id, "aaaaaaaaaaaaaaaaaaaaaaaa")
        XCTAssertEqual(ask.asker.name, "Jacques")
        XCTAssertEqual(ask.asker.avatar, "https://x/a.png")
        XCTAssertEqual(ask.askedAt, WireDate.date(from: "2026-12-06T10:00:00.000Z"))
        XCTAssertEqual(ask.askerBattery?.level, 42)
        XCTAssertEqual(ask.askerBattery?.charging, true)
    }

    func test_listRow_withoutLevel_hasNoBattery_andChargingAsTextIsRead() throws {
        let bare = try listRow(metadata: #"{"userId":"aaaaaaaaaaaaaaaaaaaaaaaa","askId":"\#(askId)"}"#)
        let textual = try listRow(metadata: #"{"userId":"aaaaaaaaaaaaaaaaaaaaaaaa","askId":"\#(askId)","level":10,"charging":"true"}"#)

        XCTAssertNil(BatteryAsked(notification: bare)?.askerBattery)
        XCTAssertEqual(BatteryAsked(notification: textual)?.askerBattery?.charging, true)
    }

    func test_listRow_withoutAskId_orOfAnotherType_isNotAnAsk() throws {
        let noAsk = try listRow(metadata: #"{"userId":"aaaaaaaaaaaaaaaaaaaaaaaa","level":42}"#)
        let answer = try listRow(metadata: #"{"userId":"aaaaaaaaaaaaaaaaaaaaaaaa","askId":"\#(askId)"}"#, type: "device_battery")

        XCTAssertNil(BatteryAsked(notification: noAsk))
        XCTAssertNil(BatteryAsked(notification: answer))
    }

    func test_listRow_isExpiredAfterTheTtlFromItsCreation() throws {
        let row = try listRow(metadata: #"{"userId":"aaaaaaaaaaaaaaaaaaaaaaaa","askId":"\#(askId)"}"#)
        let ask = try XCTUnwrap(BatteryAsked(notification: row))
        let created = try XCTUnwrap(WireDate.date(from: "2026-12-06T10:00:00.000Z"))

        XCTAssertFalse(ask.isExpired(at: created.addingTimeInterval(60)))
        XCTAssertTrue(ask.isExpired(at: created.addingTimeInterval(BatteryContract.askTtl + 1)))
    }

    func test_socketRow_readsTheSameAsk() throws {
        let event = try decode(SocketNotificationEvent.self, """
        {"id":"n1","userId":"me","type":"device_battery_ask","title":"t","content":"c",
         "actor":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","username":"jacques","displayName":"Jacques","avatar":null},
         "metadata":{"userId":"aaaaaaaaaaaaaaaaaaaaaaaa","askId":"\(askId)","level":30,"charging":false},
         "state":{"isRead":false,"readAt":null,"createdAt":"2026-12-06T10:00:00.000Z"}}
        """)

        let ask = try XCTUnwrap(BatteryAsked(notification: event.toAPINotification(createdAt: "2026-12-06T09:00:00.000Z")))

        XCTAssertEqual(ask.askId, askId)
        XCTAssertEqual(ask.askerBattery?.level, 30)
        XCTAssertEqual(ask.askedAt, WireDate.date(from: "2026-12-06T10:00:00.000Z"))
    }

    func test_asked_withoutAskId_isRefused() {
        XCTAssertThrowsError(try decode(BatteryAsked.self, """
        {"askId":"","askedAt":"2026-12-06T10:00:00.000Z","asker":{"id":"a","username":"j"},"askerBattery":null}
        """))
    }

    func test_asked_expiresAfterTheContractTtl() {
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        let event = BatteryAsked(askId: askId, askedAt: at, asker: BatteryAsker(id: "a", username: "j"))

        XCTAssertFalse(event.isExpired(at: at.addingTimeInterval(BatteryContract.askTtl)))
        XCTAssertTrue(event.isExpired(at: at.addingTimeInterval(BatteryContract.askTtl + 1)))
    }

    // MARK: - La notification device_battery_ask

    func test_pushUserInfo_readsTheStringKeysOfThePush() throws {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let event = try XCTUnwrap(BatteryAsked(pushUserInfo: [
            "type": "device_battery_ask", "askId": askId, "userId": "asker1",
            "askerLevel": "64", "askerCharging": "true",
            "senderDisplayName": "Jacques", "senderUsername": "jacques", "senderAvatar": "https://x/a.png",
        ], now: now))

        XCTAssertEqual(event.askId, askId)
        XCTAssertEqual(event.asker.id, "asker1")
        XCTAssertEqual(event.asker.name, "Jacques")
        XCTAssertEqual(event.askerBattery, BatteryAskBattery(level: 64, charging: true, measuredAt: now))
    }

    func test_pushUserInfo_privateMode_namesByTheFallback() throws {
        let event = try XCTUnwrap(BatteryAsked(pushUserInfo: [
            "type": "device_battery_ask", "askId": askId, "userId": "asker1",
            "senderDisplayName": "", "senderUsername": "",
        ], fallbackName: "Quelqu'un"))

        XCTAssertEqual(event.asker.name, "Quelqu'un")
        XCTAssertNil(event.askerBattery)
    }

    func test_pushUserInfo_otherTypeOrMissingAskId_isNil() {
        XCTAssertNil(BatteryAsked(pushUserInfo: ["type": "device_battery", "askId": askId, "userId": "u"]))
        XCTAssertNil(BatteryAsked(pushUserInfo: ["type": "device_battery_ask", "userId": "u"]))
    }

    // MARK: - battery:ask-answered

    func test_askAnswered_decodesTheAnswerAndTheLevel() throws {
        let event = try decode(BatteryAskAnswered.self, """
        {"askId":"\(askId)","userId":"bbbbbbbbbbbbbbbbbbbbbbbb","answer":"no",
         "battery":{"level":12,"charging":false,"measuredAt":"2026-12-06T10:01:00.000Z"},
         "answeredAt":"2026-12-06T10:01:02.000Z"}
        """)

        XCTAssertEqual(event.answer, .no)
        XCTAssertEqual(event.battery.level, 12)
        XCTAssertEqual(event.userId, "bbbbbbbbbbbbbbbbbbbbbbbb")
    }

    func test_askAnswered_unknownAnswer_isRefused() {
        XCTAssertThrowsError(try decode(BatteryAskAnswered.self, """
        {"askId":"\(askId)","userId":"b","answer":"maybe",
         "battery":{"level":12,"charging":false,"measuredAt":"2026-12-06T10:01:00.000Z"},"answeredAt":"x"}
        """))
    }

    func test_readerState_derivesThePhaseFromTheJoinedLevel() {
        let at = Date(timeIntervalSince1970: 0)
        XCTAssertEqual(BatteryAskBattery(level: 80, charging: true, measuredAt: at).readerState(of: "u").phase, .charging)
        XCTAssertEqual(BatteryAskBattery(level: 4, charging: false, measuredAt: at).readerState(of: "u").phase, .critical)
        let state = BatteryAskBattery(level: 64, charging: false, measuredAt: at).readerState(of: "u")
        XCTAssertEqual(state.phase, .low)
        XCTAssertEqual(state.level, 64)
        XCTAssertEqual(state.userId, "u")
    }

    // MARK: - Les charges montantes

    func test_askSocketPayload_carriesOwnOnlyWhenRead() {
        let report = BatteryReport(level: 55, charging: false, lowPower: true, measuredAt: Date(timeIntervalSince1970: 0))

        let withOwn = BatteryAskBody(own: report).socketPayload(userId: "u1")
        XCTAssertEqual(withOwn["userId"] as? String, "u1")
        XCTAssertEqual((withOwn["own"] as? [String: Any])?["level"] as? Int, 55)
        XCTAssertNil(BatteryAskBody(own: nil).socketPayload(userId: "u1")["own"])
    }

    func test_answerSocketPayload_carriesTheAnswerAndTheReport() {
        let report = BatteryReport(level: 30, charging: true, lowPower: false, measuredAt: Date(timeIntervalSince1970: 0))

        let payload = BatteryAskAnswerBody(answer: .yes, report: report).socketPayload(askId: askId)

        XCTAssertEqual(payload["askId"] as? String, askId)
        XCTAssertEqual(payload["answer"] as? String, "yes")
        XCTAssertEqual((payload["report"] as? [String: Any])?["charging"] as? Bool, true)
    }

    // MARK: - Les accusés de la socket

    func test_askOutcome_timeout_fallsBackToREST() {
        XCTAssertNil(BatteryAskSocketSender.askOutcome(.timedOut))
        XCTAssertNil(BatteryAskSocketSender.answerOutcome(.timedOut))
    }

    func test_answerOutcome_gone_isReadByItsCode() {
        let refusal = SocketAckRefusal(response: ["success": false, "code": BatteryErrorCode.askGone])
        XCTAssertEqual(BatteryAskSocketSender.answerOutcome(.refused(refusal)), .gone)
    }

    func test_askOutcome_tooSoon_isReadByItsCode() {
        let refusal = SocketAckRefusal(response: ["success": false, "code": BatteryErrorCode.pullTooSoon])
        XCTAssertEqual(BatteryAskSocketSender.askOutcome(.refused(refusal)), .tooSoon)
    }

    // MARK: - REST

    private func makeService() -> (BatteryService, MockAPIClient) {
        let api = MockAPIClient()
        return (BatteryService(api: api), api)
    }

    func test_ask_postsOwn_andReturnsTheAskId() async {
        let (service, api) = makeService()
        api.stubWire("/relations/u1/battery/ask",
                     json: #"{"success":true,"data":{"askId":"\#(askId)","askedAt":"2026-12-06T10:00:00.000Z"}}"#)
        let report = BatteryReport(level: 70, charging: false, lowPower: false, measuredAt: Date(timeIntervalSince1970: 0))

        let outcome = await service.ask(userId: "u1", own: report)

        XCTAssertEqual(api.lastRequest?.method, "POST")
        XCTAssertEqual((api.lastRequest?.bodyJSON?["own"] as? [String: Any])?["level"] as? Int, 70)
        XCTAssertEqual(outcome, .asked(askId: askId, at: WireDate.date(from: "2026-12-06T10:00:00.000Z") ?? Date()))
    }

    func test_ask_refusals_areReadByTheirCode() async {
        let cases: [(String, Int, BatteryAskOutcome)] = [
            (BatteryErrorCode.pullTooSoon, 429, .tooSoon),
            (BatteryErrorCode.pullForbidden, 403, .forbidden),
            ("OTHER", 500, .failed),
        ]
        for (code, status, expected) in cases {
            let (service, api) = makeService()
            api.stubError("/relations/u1/battery/ask",
                          error: MeeshyError.rejected(APIRejection(statusCode: status, code: code, message: "refus")))
            let outcome = await service.ask(userId: "u1", own: nil)
            XCTAssertEqual(outcome, expected, code)
        }
    }

    func test_answerAsk_postsTheAnswerAndTheReport() async {
        let (service, api) = makeService()
        api.stubWire("/relations/battery/asks/\(askId)/answer",
                     json: #"{"success":true,"data":{"answeredAt":"2026-12-06T10:01:00.000Z"}}"#)
        let report = BatteryReport(level: 20, charging: false, lowPower: true, measuredAt: Date(timeIntervalSince1970: 0))

        let outcome = await service.answerAsk(askId: askId, answer: .no, report: report)

        XCTAssertEqual(api.lastRequest?.bodyJSON?["answer"] as? String, "no")
        XCTAssertEqual((api.lastRequest?.bodyJSON?["report"] as? [String: Any])?["level"] as? Int, 20)
        XCTAssertEqual(outcome, .answered(at: WireDate.date(from: "2026-12-06T10:01:00.000Z") ?? Date()))
    }

    func test_answerAsk_gone_isReadByItsCode() async {
        let (service, api) = makeService()
        api.stubError("/relations/battery/asks/\(askId)/answer",
                      error: MeeshyError.rejected(APIRejection(statusCode: 410, code: BatteryErrorCode.askGone, message: "gone")))

        let outcome = await service.answerAsk(
            askId: askId, answer: .yes,
            report: BatteryReport(level: 20, charging: false, lowPower: false, measuredAt: Date(timeIntervalSince1970: 0))
        )

        XCTAssertEqual(outcome, .gone)
    }
}
