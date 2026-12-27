import XCTest
@testable import MeeshySDK

final class ActiveCallServiceTests: XCTestCase {

    private func makeSUT() -> (sut: ActiveCallService, api: MockAPIClient) {
        let api = MockAPIClient()
        let sut = ActiveCallService(api: api)
        return (sut, api)
    }

    private func makeSession(
        id: String = "call-1",
        conversationId: String = "conv-1",
        mode: String = "p2p",
        status: String = "active",
        callType: String? = nil,
        participants: [ActiveCallParticipant] = []
    ) -> ActiveCallSession {
        ActiveCallSession(
            id: id, conversationId: conversationId, mode: mode, status: status,
            metadata: callType.map { ActiveCallMetadata(type: $0) },
            participants: participants
        )
    }

    func test_activeCall_hitsConversationScopedEndpoint() async throws {
        let (sut, api) = makeSUT()
        api.stub("/conversations/conv-1/active-call", result: APIResponse<ActiveCallSession?>(success: true, data: nil, error: nil))

        _ = try await sut.activeCall(conversationId: "conv-1")

        XCTAssertEqual(api.lastRequest?.path, "/conversations/conv-1/active-call")
        XCTAssertEqual(api.lastRequest?.method, "GET")
    }

    func test_activeCall_whenNoActiveCall_returnsNil() async throws {
        let (sut, api) = makeSUT()
        api.stub("/conversations/conv-1/active-call", result: APIResponse<ActiveCallSession?>(success: true, data: nil, error: nil))

        let result = try await sut.activeCall(conversationId: "conv-1")

        XCTAssertNil(result)
    }

    func test_activeCall_whenActiveCallExists_returnsSession() async throws {
        let (sut, api) = makeSUT()
        // Wire truth: mode stays p2p; the video nature travels in metadata.type.
        let session = makeSession(callType: "video", participants: [
            ActiveCallParticipant(userId: "user-1", user: ActiveCallParticipantUser(id: "user-1", username: "alice", displayName: "Alice")),
            ActiveCallParticipant(userId: "user-2", user: ActiveCallParticipantUser(id: "user-2", username: "bob", displayName: "Bob"))
        ])
        api.stub("/conversations/conv-1/active-call", result: APIResponse<ActiveCallSession?>(success: true, data: session, error: nil))

        let result = try await sut.activeCall(conversationId: "conv-1")

        XCTAssertEqual(result?.id, "call-1")
        XCTAssertTrue(result?.isVideo ?? false)
        XCTAssertEqual(result?.remoteParticipant(currentUserId: "user-1")?.userId, "user-2")
    }

    func test_activeCall_propagatesError() async throws {
        let (sut, api) = makeSUT()
        api.errorToThrow = APIError.unauthorized

        do {
            _ = try await sut.activeCall(conversationId: "conv-1")
            XCTFail("Expected activeCall to throw")
        } catch {
            XCTAssertTrue(error is APIError)
        }
    }

    // MARK: - #19650 — la session d'UN appel, lue par son id (membre comme invité)

    func test_callSession_hitsTheCallScopedEndpoint() async throws {
        let (sut, api) = makeSUT()
        api.stub("/calls/call-1", result: APIResponse<ActiveCallSession>(success: true, data: makeSession(), error: nil))

        let result = try await sut.callSession(callId: "call-1")

        XCTAssertEqual(api.lastRequest?.path, "/calls/call-1")
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(result?.id, "call-1")
    }

    func test_callSession_whenTheCallIsGone_returnsNil() async throws {
        let (sut, api) = makeSUT()
        api.errorToThrow = APIError.serverError(404, "CALL_NOT_FOUND")

        let result = try await sut.callSession(callId: "call-1")

        XCTAssertNil(result)
    }

    func test_callSession_refused_propagatesTheError() async {
        let (sut, api) = makeSUT()
        api.errorToThrow = APIError.serverError(403, "PERMISSION_DENIED")

        do {
            _ = try await sut.callSession(callId: "call-1")
            XCTFail("Expected callSession to throw")
        } catch {
            XCTAssertTrue(error is APIError)
        }
    }

    // MARK: - #9111 — l'appel EN COURS de l'utilisateur, relu au lancement

    func test_ownActiveCall_hitsTheUserScopedEndpoint() async throws {
        let (sut, api) = makeSUT()
        api.stub("/calls/active", result: APIResponse<ActiveCallSession?>(success: true, data: makeSession(), error: nil))

        let result = try await sut.ownActiveCall()

        XCTAssertEqual(api.lastRequest?.path, "/calls/active")
        XCTAssertEqual(result?.id, "call-1")
    }

    func test_ownActiveCall_whenGatewayAnswers404_returnsNil() async throws {
        let (sut, api) = makeSUT()
        api.errorToThrow = APIError.serverError(404, "NO_ACTIVE_CALL")

        let result = try await sut.ownActiveCall()

        XCTAssertNil(result)
    }

    func test_ownActiveCall_propagatesOtherErrors() async {
        let (sut, api) = makeSUT()
        api.errorToThrow = APIError.unauthorized

        do {
            _ = try await sut.ownActiveCall()
            XCTFail("Expected ownActiveCall to throw")
        } catch {
            XCTAssertTrue(error is APIError)
        }
    }

    // MARK: - #26649 — « aucun appel » se demande en réponse, plus en erreur

    /// Les réponses de `GET /calls/active`, relevées sur la vraie route
    /// (`services/gateway/src/routes/calls-consultation.ts`, sous Fastify).
    private enum Wire {
        static let noCall = #"{"success":true,"data":null}"#

        /// Une passerelle d'avant `absence=ok` ignore le paramètre et garde son 404.
        static let olderGatewayNoCall = #"{"success":false,"error":"NO_ACTIVE_CALL","message":"NO_ACTIVE_CALL"}"#

        static let outage = #"{"success":false,"error":"INTERNAL_ERROR","message":"INTERNAL_ERROR"}"#

        static let liveCall = """
        {"success":true,"data":{"id":"507f1f77bcf86cd799439033","conversationId":"507f1f77bcf86cd799439044",
        "initiatorId":"p-2","mode":"p2p","status":"active","metadata":{"type":"video"},
        "startedAt":"2026-12-27T10:00:00.000Z","answeredAt":"2026-12-27T10:00:05.000Z","endedAt":null,
        "reactionCounts":{},"participants":[
        {"id":"line-1","userId":"507f1f77bcf86cd799439022","role":"participant",
        "joinedAt":"2026-12-27T10:00:05.000Z","leftAt":null,"isMuted":false,"isVideoOff":false,
        "user":{"id":"507f1f77bcf86cd799439022","username":"alice","displayName":"Alice","avatar":null}},
        {"id":"line-2","userId":"507f1f77bcf86cd799439055","role":"initiator",
        "joinedAt":"2026-12-27T10:00:00.000Z","leftAt":null,"isMuted":false,"isVideoOff":false,
        "user":{"id":"507f1f77bcf86cd799439055","username":"bob","displayName":"Bob","avatar":null}}],
        "participantCount":2}}
        """
    }

    private static let absenceIsAnAnswer = [URLQueryItem(name: "absence", value: "ok")]

    /// Le refus tel que le VRAI client le lève : la charge servie passe par son classifieur.
    private func refusalThrownByTheClient(status: Int, body: String) -> Error? {
        let verdict = APIFailureVerdict.classify(
            statusCode: status, data: Data(body.utf8),
            authKind: CallsEndpoint.active.authKind, rejectionPolicy: CallsEndpoint.active.rejectionPolicy,
            dailyLimit: nil, slowMode: nil, decoder: MeeshyCoders.decoder(.api)
        )
        guard case .thrown(let error) = verdict else { return nil }
        return error
    }

    func test_ownActiveCall_asksForAbsenceAsAnAnswer_inASingleRequest() async throws {
        let (sut, api) = makeSUT()
        api.stubWire("/calls/active", json: Wire.noCall)

        _ = try await sut.ownActiveCall()

        XCTAssertEqual(api.requestCount, 1)
        XCTAssertEqual(api.lastRequest?.path, "/calls/active")
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(api.lastRequest?.queryItems, Self.absenceIsAnAnswer)
    }

    func test_ownActiveCall_whenTheGatewayServesNoCall_returnsNil() async throws {
        let (sut, api) = makeSUT()
        api.stubWire("/calls/active", json: Wire.noCall)

        let result = try await sut.ownActiveCall()

        XCTAssertNil(result)
    }

    func test_ownActiveCall_whenAnOlderGatewayAnswers404_returnsNil() async throws {
        let (sut, api) = makeSUT()
        let refusal = try XCTUnwrap(refusalThrownByTheClient(status: 404, body: Wire.olderGatewayNoCall))
        api.stubError("/calls/active", error: refusal)

        let result = try await sut.ownActiveCall()

        XCTAssertNil(result)
        XCTAssertEqual(api.requestCount, 1, "le repli ne redemande rien : le 404 est la réponse")
        XCTAssertEqual(api.lastRequest?.queryItems, Self.absenceIsAnAnswer)
    }

    func test_ownActiveCall_whenACallIsServed_decodesIt() async throws {
        let (sut, api) = makeSUT()
        api.stubWire("/calls/active", json: Wire.liveCall)

        let session = try await sut.ownActiveCall()

        XCTAssertEqual(session?.id, "507f1f77bcf86cd799439033")
        XCTAssertEqual(session?.conversationId, "507f1f77bcf86cd799439044")
        XCTAssertEqual(session?.isVideo, true)
        XCTAssertEqual(session?.isStillIn(currentUserId: "507f1f77bcf86cd799439022"), true)
        XCTAssertEqual(session?.remoteParticipant(currentUserId: "507f1f77bcf86cd799439022")?.user?.username, "bob")
    }

    /// Une panne n'est pas une absence : seul le 404 se lit « aucun appel ».
    func test_ownActiveCall_whenTheGatewayFails_propagatesTheError() async throws {
        let (sut, api) = makeSUT()
        let outage = try XCTUnwrap(refusalThrownByTheClient(status: 500, body: Wire.outage))
        api.stubError("/calls/active", error: outage)

        do {
            _ = try await sut.ownActiveCall()
            XCTFail("une panne doit remonter")
        } catch {
            guard case MeeshyError.server(statusCode: 500, message: _) = error else {
                return XCTFail("attendu : la panne servie, reçu \(error)")
            }
        }
    }

    // MARK: - #26649 — sur le fil, par le VRAI client

    /// Le double ne voit ni l'adresse qui part, ni le refus que `APIClient` lève : l'ancien repli
    /// n'attrapait qu'une erreur que seuls les doubles levaient. Ici la passerelle est un `URLProtocol`.
    private func makeSUTOnTheWire(status: Int, body: String) -> ActiveCallService {
        ActiveCallWireStub.answer = (status, Data(body.utf8))
        ActiveCallWireStub.asked = []
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ActiveCallWireStub.self]
        return ActiveCallService(api: APIClient(urlSession: URLSession(configuration: configuration)))
    }

    func test_ownActiveCall_onTheWire_asksForAbsenceInTheAddress_andReadsNoCall() async throws {
        let sut = makeSUTOnTheWire(status: 200, body: Wire.noCall)

        let result = try await sut.ownActiveCall()

        XCTAssertNil(result)
        XCTAssertEqual(ActiveCallWireStub.asked.count, 1)
        XCTAssertEqual(ActiveCallWireStub.asked.first?.hasSuffix("/api/v1/calls/active?absence=ok"), true)
    }

    func test_ownActiveCall_onTheWire_whenAnOlderGatewayAnswers404_returnsNil() async throws {
        let sut = makeSUTOnTheWire(status: 404, body: Wire.olderGatewayNoCall)

        let result = try await sut.ownActiveCall()

        XCTAssertNil(result)
        XCTAssertEqual(ActiveCallWireStub.asked.count, 1, "le 404 est la réponse : rien n'est redemandé")
    }

    func test_ownActiveCall_onTheWire_whenTheGatewayFails_propagatesTheError() async throws {
        let sut = makeSUTOnTheWire(status: 500, body: Wire.outage)

        do {
            _ = try await sut.ownActiveCall()
            XCTFail("une panne doit remonter")
        } catch {
            guard case MeeshyError.server(statusCode: 500, message: _) = error else {
                return XCTFail("attendu : la panne servie, reçu \(error)")
            }
        }
    }
}

/// La passerelle vue du fil : elle note l'adresse demandée et sert la réponse confiée.
private final class ActiveCallWireStub: URLProtocol {
    nonisolated(unsafe) static var answer: (status: Int, body: Data) = (500, Data())
    nonisolated(unsafe) static var asked: [String] = []

    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override nonisolated func startLoading() {
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: Self.answer.status, httpVersion: "HTTP/1.1", headerFields: nil) else { return }
        Self.asked.append(url.absoluteString)
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.answer.body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override nonisolated func stopLoading() {}
}
