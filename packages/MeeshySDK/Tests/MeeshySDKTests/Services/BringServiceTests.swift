import XCTest
@testable import MeeshySDK

/// `BringService` (#13936) — les routes du Bring et le réglage par personne. La passerelle fait foi
/// (`services/gateway/src/routes/bring/`) ; le service range chaque refus par ce que l'écran en DIT.
final class BringServiceTests: XCTestCase {

    private func makeSUT() -> (service: BringService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (BringService(api: api), api)
    }

    private func sent(_ remaining: Int?) -> BringSent {
        BringSent(bringId: "b1", toUserId: "u1", sentAt: "2026-11-07T10:00:00.000Z",
                  expiresAt: "2026-11-07T10:02:00.000Z", perDay: 1, remainingToday: remaining)
    }

    func test_availability_getsTheBringOfThisPerson() async throws {
        let (service, api) = makeSUT()
        api.stub("/bring/u1", result: APIResponse<BringAvailability>(
            success: true, data: BringAvailability(userId: "u1", available: true, perDay: 3, remainingToday: 2), error: nil))

        let availability = try await service.availability(userId: "u1")

        XCTAssertEqual(api.lastRequest?.endpoint, "/bring/u1")
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(availability.remainingToday, 2)
        XCTAssertTrue(availability.available)
    }

    func test_availability_readsUnlimitedAsNil() throws {
        let json = #"{"userId":"u1","available":true,"perDay":null,"remainingToday":null,"resetsAt":"2026-11-08T00:00:00.000Z"}"#
        let decoded = try JSONDecoder().decode(BringAvailability.self, from: Data(json.utf8))
        XCTAssertNil(decoded.perDay)
        XCTAssertNil(decoded.remainingToday)
        XCTAssertFalse(decoded.isExhausted)
    }

    func test_send_postsAndReadsTheSentBring() async {
        let (service, api) = makeSUT()
        api.stub("/bring/u1", result: APIResponse<BringSent>(success: true, data: sent(0), error: nil))

        let outcome = await service.send(userId: "u1")

        XCTAssertEqual(api.lastRequest?.method, "POST")
        XCTAssertEqual(outcome, .sent(sent(0)))
    }

    // MARK: - Messages prêts et réponses (#26042)

    func test_theWireIdentifiersAreTheServerOnes() {
        XCTAssertEqual(BringMessage.allCases.map(\.rawValue), ["call_me", "need_help", "where_are_you"])
        XCTAssertEqual(BringStopReply.allCases.map(\.rawValue),
                       ["ok", "available", "coming", "operational", "yo_bro", "yo_sis", "yep",
                        "call_you_back", "five_minutes", "not_now", "call_me", "where_are_you"])
    }

    func test_send_withoutAMessage_sendsTheSameEmptyBody() async {
        let (service, api) = makeSUT()
        api.stub("/bring/u1", result: APIResponse<BringSent>(success: true, data: sent(0), error: nil))

        _ = await service.send(userId: "u1")
        _ = await service.send(userId: "u1", message: nil)

        XCTAssertEqual(api.requestCount, 2)
        for request in api.requests {
            XCTAssertEqual(request.method, "POST")
            XCTAssertEqual(request.bodyJSON?.count, 0)
        }
    }

    func test_send_withAMessage_sendsOnlyItsIdentifier() async {
        for message in BringMessage.allCases {
            let (service, api) = makeSUT()
            api.stub("/bring/u1", result: APIResponse<BringSent>(success: true, data: sent(0), error: nil))

            let outcome = await service.send(userId: "u1", message: message)

            XCTAssertEqual(outcome, .sent(sent(0)))
            XCTAssertEqual(api.lastRequest?.bodyJSON as? [String: String], ["message": message.rawValue])
            XCTAssertEqual(api.lastRequest?.rejectionPolicy, .structured)
        }
    }

    func test_stop_sendsEachReply() async throws {
        for reply in BringStopReply.allCases {
            let (service, api) = stoppable()
            try await service.stop(bringId: "b1", reply: reply)
            XCTAssertEqual(api.lastRequest?.bodyJSON as? [String: String], ["reply": reply.rawValue])
        }
    }

    func test_pushes_readEveryIdentifier_andStillRingOnAnUnknownOne() {
        let ring: [AnyHashable: Any] = [
            "type": "bring", "bringId": "b1", "fromUserId": "u2",
            "sentAt": "2026-11-07T10:00:00.000Z", "expiresAt": "2026-11-07T10:02:00.000Z",
        ]
        for message in BringMessage.allCases {
            XCTAssertEqual(BringRing(push: ring.merging(["message": message.rawValue]) { $1 })?.message, message)
        }
        let unreadable: [[AnyHashable: Any]] = [[:], ["message": "dance"], ["message": 3], ["message": ["id": "call_me"]], ["message": NSNull()]]
        for extra in unreadable {
            let read = BringRing(push: ring.merging(extra) { $1 })
            XCTAssertEqual(read?.bringId, "b1")
            XCTAssertNil(read?.message)
        }
        for reply in BringStopReply.allCases {
            XCTAssertEqual(BringStopped(push: ["type": "bring_stopped", "bringId": "b1", "reply": reply.rawValue])?.reply, reply)
        }
    }

    func test_send_forbiddenMakesTheButtonDisappearWithoutAReason() async {
        let (service, api) = makeSUT()
        api.stubError("/bring/u1", error: MeeshyError.forbidden(reason: "Bring indisponible", body: nil))

        let outcome = await service.send(userId: "u1")

        XCTAssertEqual(outcome, .gone)
    }

    func test_send_asksForTheServedRefusalCode() async {
        let (service, api) = makeSUT()
        api.stub("/bring/u1", result: APIResponse<BringSent>(success: true, data: sent(0), error: nil))

        _ = await service.send(userId: "u1")

        XCTAssertEqual(api.lastRequest?.rejectionPolicy, .structured)
    }

    func test_send_cancelledBeforeRinging_saysNothingFailed() async {
        let (service, api) = makeSUT()
        api.stubError("/bring/u1", error: MeeshyError.rejected(APIRejection(statusCode: 404, code: "BRING_CANCELLED", message: "x")))

        let outcome = await service.send(userId: "u1")

        XCTAssertEqual(outcome, .cancelled)
    }

    func test_sendOutcome_anyOtherRefusalStaysAFailure() {
        XCTAssertEqual(BringSendOutcome.from(MeeshyError.rejected(APIRejection(statusCode: 404, code: "BRING_NOT_FOUND", message: "x"))), .failed)
        XCTAssertEqual(BringSendOutcome.from(MeeshyError.server(statusCode: 404, message: "x")), .failed)
    }

    func test_sendOutcome_readsQuotaOfflineAndFailure() {
        XCTAssertEqual(BringSendOutcome.from(MeeshyError.server(statusCode: 429, message: "Trop de requetes")), .quota)
        XCTAssertEqual(BringSendOutcome.from(MeeshyError.network(.noConnection)), .offline)
        XCTAssertEqual(BringSendOutcome.from(URLError(.notConnectedToInternet)), .offline)
        XCTAssertEqual(BringSendOutcome.from(MeeshyError.server(statusCode: 503, message: "x")), .failed)
    }

    func test_stop_deletesTheBring() async throws {
        let (service, api) = makeSUT()
        api.stub("/bring/b1", result: APIResponse<BringService.StopAck>(
            success: true, data: BringService.StopAck(bringId: "b1", stopped: true), error: nil))

        try await service.stop(bringId: "b1")

        XCTAssertEqual(api.lastRequest?.endpoint, "/bring/b1")
        XCTAssertEqual(api.lastRequest?.method, "DELETE")
    }

    // MARK: - « Je vais bien » (#26023, serveur #26024)

    private func stoppable() -> (service: BringService, api: MockAPIClient) {
        let (service, api) = makeSUT()
        api.stub("/bring/b1", result: APIResponse<BringService.StopAck>(
            success: true, data: BringService.StopAck(bringId: "b1", stopped: true), error: nil))
        return (service, api)
    }

    func test_stop_withoutAReply_sendsNoBody() async throws {
        let (service, api) = stoppable()

        try await service.stop(bringId: "b1", reply: nil)
        XCTAssertEqual(api.lastRequest?.method, "DELETE")
        XCTAssertNil(api.lastRequest?.bodyJSON)

        try await service.stop(bringId: "b1")
        XCTAssertEqual(api.requestCount, 2)
        XCTAssertNil(api.lastRequest?.bodyJSON)
    }

    func test_stop_sayingIAmFine_sendsOnlyTheReply() async throws {
        let (service, api) = stoppable()

        try await service.stop(bringId: "b1", reply: .ok)

        XCTAssertEqual(api.lastRequest?.endpoint, "/bring/b1")
        XCTAssertEqual(api.lastRequest?.method, "DELETE")
        XCTAssertEqual(api.lastRequest?.bodyJSON as? [String: String], ["reply": "ok"])
    }

    func test_stoppedPush_readsTheReply_andToleratesAnUnknownOrAbsentOne() {
        let push: [AnyHashable: Any] = ["type": "bring_stopped", "bringId": "b1", "reason": "recipient"]
        let fine = BringStopped(push: push.merging(["reply": "ok"]) { $1 })
        XCTAssertEqual(fine?.reply, .ok)
        XCTAssertEqual(fine?.reason, .recipient)
        XCTAssertNotNil(BringStopped(push: push))
        XCTAssertNil(BringStopped(push: push)?.reply)
        let unknown = BringStopped(push: push.merging(["reply": "later"]) { $1 })
        XCTAssertEqual(unknown?.bringId, "b1")
        XCTAssertNil(unknown?.reply)
    }

    func test_setBringBlocked_putsTheStrictBody() async throws {
        let (service, api) = makeSUT()
        api.stub("/relations/u1/settings", result: APIResponse<RelationPersonSettings>(
            success: true, data: RelationPersonSettings(userId: "u1", bringBlocked: true), error: nil))

        let served = try await service.setBringBlocked(userId: "u1", blocked: true)

        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["bringBlocked"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["bringBlocked"] as? Bool, true)
        XCTAssertTrue(served.bringBlocked)
    }

    func test_setTalkieBlocked_putsOnlyThatField() async throws {
        let (service, api) = makeSUT()
        api.stub("/relations/u1/settings", result: APIResponse<RelationPersonSettings>(
            success: true, data: RelationPersonSettings(userId: "u1", bringBlocked: false, talkieBlocked: true), error: nil))

        let served = try await service.setReceptionBlocked(.talkie, userId: "u1", blocked: true)

        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["talkieBlocked"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["talkieBlocked"] as? Bool, true)
        XCTAssertTrue(served.isBlocked(.talkie))
        XCTAssertFalse(served.isBlocked(.bring))
    }

    func test_setTogetherBlocked_putsOnlyThatField() async throws {
        let (service, api) = makeSUT()
        api.stub("/relations/u1/settings", result: APIResponse<RelationPersonSettings>(
            success: true, data: RelationPersonSettings(userId: "u1", bringBlocked: false, togetherBlocked: true), error: nil))

        let served = try await service.setReceptionBlocked(.together, userId: "u1", blocked: true)

        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["togetherBlocked"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["togetherBlocked"] as? Bool, true)
        XCTAssertTrue(served.isBlocked(.together))
        XCTAssertFalse(served.isBlocked(.talkie))
    }

    func test_grantListeningCategory_putsOnlyThatField() async throws {
        let (service, api) = makeSUT()
        api.stub("/relations/u1/settings", result: APIResponse<RelationPersonSettings>(
            success: true, data: RelationPersonSettings(userId: "u1", bringBlocked: false, listeningCategoryShared: true), error: nil))

        let served = try await service.setShareGranted(.listeningCategory, userId: "u1", granted: true)

        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["listeningCategoryShared"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["listeningCategoryShared"] as? Bool, true)
        XCTAssertTrue(served.isGranted(.listeningCategory))
    }

    func test_personSettings_readsTheListeningShares_andAnOldServerRefusesThem() throws {
        let served = try JSONDecoder().decode(RelationPersonSettings.self, from: Data(
            #"{"userId":"u1","bringBlocked":false,"talkieBlocked":false,"listeningCategoryShared":true,"listeningTitleShared":true}"#.utf8))
        XCTAssertTrue(served.listeningCategoryShared)
        XCTAssertTrue(served.listeningTitleShared)

        let old = try JSONDecoder().decode(RelationPersonSettings.self, from: Data(#"{"userId":"u1","bringBlocked":false}"#.utf8))
        XCTAssertFalse(old.isGranted(.listeningCategory))
        XCTAssertFalse(old.listeningTitleShared)
    }

    func test_personSettings_readsTalkieBlocked() throws {
        let decoded = try JSONDecoder().decode(
            RelationPersonSettings.self, from: Data(#"{"userId":"u1","bringBlocked":false,"talkieBlocked":true}"#.utf8))
        XCTAssertTrue(decoded.talkieBlocked)
    }

    func test_personSettings_readsTogetherBlocked_andAnOldServerLeavesItOpen() throws {
        let served = try JSONDecoder().decode(
            RelationPersonSettings.self, from: Data(#"{"userId":"u1","bringBlocked":false,"togetherBlocked":true}"#.utf8))
        XCTAssertTrue(served.togetherBlocked)
        XCTAssertTrue(served.isServed(.together))

        let old = try JSONDecoder().decode(RelationPersonSettings.self, from: Data(#"{"userId":"u1","bringBlocked":false}"#.utf8))
        XCTAssertFalse(old.isBlocked(.together))
    }

    func test_personSettings_aMissingFieldIsTheDefault() throws {
        let decoded = try JSONDecoder().decode(RelationPersonSettings.self, from: Data(#"{"userId":"u1"}"#.utf8))
        XCTAssertFalse(decoded.bringBlocked)
        XCTAssertFalse(decoded.talkieBlocked)
    }

    // MARK: - Les nouveautés d'une personne (#19433, serveur #19434)

    func test_personSettings_newsNotifyAbsent_isNotServed() throws {
        let old = try JSONDecoder().decode(RelationPersonSettings.self, from: Data(#"{"userId":"u1","bringBlocked":false}"#.utf8))
        XCTAssertNil(old.newsNotify)
        XCTAssertNil(old.isSubscribed(.news))
    }

    func test_personSettings_newsNotifyServed_isRead() throws {
        let served = try JSONDecoder().decode(
            RelationPersonSettings.self, from: Data(#"{"userId":"u1","bringBlocked":false,"newsNotify":true}"#.utf8))
        XCTAssertEqual(served.newsNotify, true)
        XCTAssertEqual(served.isSubscribed(.news), true)
    }

    func test_setNewsNotify_putsOnlyThatField() async throws {
        let (service, api) = makeSUT()
        api.stub("/relations/u1/settings", result: APIResponse<RelationPersonSettings>(
            success: true, data: RelationPersonSettings(userId: "u1", bringBlocked: false, newsNotify: false), error: nil))

        let served = try await service.setSubscribed(.news, userId: "u1", subscribed: false)

        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["newsNotify"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["newsNotify"] as? Bool, false)
        XCTAssertEqual(served.newsNotify, false)
    }

    // MARK: - La position continue d'un Sang (#19479, serveur #19454)

    func test_personSettings_bloodLocationMutedAbsent_isNotServed() throws {
        let old = try JSONDecoder().decode(RelationPersonSettings.self, from: Data(#"{"userId":"u1","bringBlocked":false}"#.utf8))
        XCTAssertNil(old.bloodLocationMuted)
        XCTAssertFalse(old.isServed(.bloodLocation))
        XCTAssertFalse(old.isBlocked(.bloodLocation))
        XCTAssertTrue(old.isServed(.bring))
        XCTAssertTrue(old.isServed(.talkie))
    }

    func test_personSettings_bloodLocationMutedServed_isRead() throws {
        let open = try JSONDecoder().decode(
            RelationPersonSettings.self, from: Data(#"{"userId":"u1","bringBlocked":false,"bloodLocationMuted":false}"#.utf8))
        let muted = try JSONDecoder().decode(
            RelationPersonSettings.self, from: Data(#"{"userId":"u1","bringBlocked":false,"bloodLocationMuted":true}"#.utf8))
        XCTAssertTrue(open.isServed(.bloodLocation))
        XCTAssertFalse(open.isBlocked(.bloodLocation))
        XCTAssertTrue(muted.isBlocked(.bloodLocation))
    }

    func test_muteBloodLocation_putsOnlyThatField() async throws {
        let (service, api) = makeSUT()
        api.stub("/relations/u1/settings", result: APIResponse<RelationPersonSettings>(
            success: true, data: RelationPersonSettings(userId: "u1", bringBlocked: false, bloodLocationMuted: true), error: nil))

        let served = try await service.setReceptionBlocked(.bloodLocation, userId: "u1", blocked: true)

        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["bloodLocationMuted"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["bloodLocationMuted"] as? Bool, true)
        XCTAssertTrue(served.isBlocked(.bloodLocation))
    }

    // MARK: - Pushes

    func test_ringPush_isReadIntoTheSameShapeAsTheSocket() {
        let ring = BringRing(push: [
            "type": "bring", "bringId": "b1", "fromUserId": "u2",
            "sentAt": "2026-11-07T10:00:00.000Z", "expiresAt": "2026-11-07T10:02:00.000Z",
            "title": "Alice", "body": "x", "stopLabel": "Arrêter",
        ])
        XCTAssertEqual(ring?.bringId, "b1")
        XCTAssertEqual(ring?.fromUserId, "u2")
    }

    func test_anotherPush_isNotABring() {
        XCTAssertNil(BringRing(push: ["type": "message", "bringId": "b1"]))
        XCTAssertNil(BringStopped(push: ["type": "bring", "bringId": "b1"]))
        XCTAssertEqual(BringStopped(push: ["type": "bring_stopped", "bringId": "b1", "reason": "sender"])?.reason, .sender)
    }

    func test_deadline_isTheServedOneOrTheWindow() {
        let now = Date(timeIntervalSince1970: 1_000)
        let served = BringRing(bringId: "b", fromUserId: "u", toUserId: "me", sentAt: "", expiresAt: "2026-11-07T10:02:00.000Z")
        XCTAssertEqual(served.deadline(now: now), BringInstant.parse("2026-11-07T10:02:00Z"))
        let unreadable = BringRing(bringId: "b", fromUserId: "u", toUserId: "me", sentAt: "", expiresAt: "?")
        XCTAssertEqual(unreadable.deadline(now: now), now.addingTimeInterval(120))
    }
}
