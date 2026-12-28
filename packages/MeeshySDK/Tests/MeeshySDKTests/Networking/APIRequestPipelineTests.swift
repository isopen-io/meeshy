import XCTest
@testable import MeeshySDK

/// Les décisions du pipeline de `APIClient`, lues sans réseau : une fonction pure
/// par question (« que construit-on ? », « rejoue-t-on ? », « que lève-t-on ? »).
final class APIRequestPipelineTests: XCTestCase {

    private func serverParts(_ error: Error?) -> (status: Int, message: String)? {
        guard let error, case MeeshyError.server(let status, let message) = error else { return nil }
        return (status, message)
    }

    private func thrown(_ verdict: APIFailureVerdict) -> MeeshyError? {
        guard case .thrown(let error) = verdict else { return nil }
        return error
    }

    private func classify(
        status: Int,
        body: String = "{}",
        authKind: MeeshyEndpointAuthKind = .bearer,
        rejection: MeeshyEndpointRejectionPolicy = .opaque
    ) -> APIFailureVerdict {
        let data = Data(body.utf8)
        let url = URL(string: "https://x.test/api/v1/conversations")!
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
        return APIFailureVerdict.classify(
            statusCode: status, data: data, authKind: authKind, rejectionPolicy: rejection,
            dailyLimit: status == 429 ? DailyGestureLimit.fromBody(data) : nil,
            slowMode: NewcomerSlowMode.fromResponse(response, body: data),
            decoder: MeeshyCoders.decoder(.api)
        )
    }

    // MARK: - APIRequestBuilder.url

    func test_url_appendsQueryItems_andLeavesURLUntouchedWhenEmpty() throws {
        let base = "https://x.test/api/v1/conversations"
        let withQuery = try APIRequestBuilder.url(urlString: base, queryItems: [URLQueryItem(name: "limit", value: "20")])
        XCTAssertEqual(withQuery.absoluteString, "\(base)?limit=20")
        XCTAssertEqual(try APIRequestBuilder.url(urlString: base, queryItems: []).absoluteString, base)
        XCTAssertEqual(try APIRequestBuilder.url(urlString: base, queryItems: nil).absoluteString, base)
    }

    /// Une adresse passée en paramètre arrive telle quelle : « + » y est un caractère, jamais une espace (#26656).
    func test_url_plusInAQueryValue_isEscapedSoTheServerReadsItBack() throws {
        let items = [URLQueryItem(name: "url", value: "https://exemple.org/?q=a+b&page=2")]

        let url = try APIRequestBuilder.url(urlString: "https://x.test/api/v1/link-preview", queryItems: items)

        let components = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false))
        let query = try XCTUnwrap(components.percentEncodedQuery)
        XCTAssertFalse(query.contains("+"))
        XCTAssertTrue(query.contains("a%2Bb"))
        XCTAssertEqual(components.queryItems, items, "la valeur se relit telle quelle")
    }

    func test_url_withEmptyPathSegment_throwsInvalidURL() {
        XCTAssertThrowsError(
            try APIRequestBuilder.url(urlString: "https://x/api/v1/conversations//messages", queryItems: nil)
        ) { error in
            XCTAssertEqual(self.serverParts(error)?.status, 0)
            XCTAssertEqual(self.serverParts(error)?.message, "URL invalide")
        }
    }

    // MARK: - APIRequestBuilder.request

    private let sampleURL = URL(string: "https://x.test/api/v1/conversations")!

    func test_request_callerHeadersOverrideContentTypeAndAuthorization() {
        let request = APIRequestBuilder.request(
            url: sampleURL, method: "POST", clientHeaders: [:], credential: .bearer("T"),
            body: Data("b".utf8), headers: ["Content-Type": "text/plain", "Authorization": "Bearer X"]
        )
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "text/plain")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer X")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.httpBody, Data("b".utf8))
    }

    func test_request_credentialOverridesClientInfoHeader_andAnonymousUsesXSessionToken() {
        let bearer = APIRequestBuilder.request(
            url: sampleURL, method: "GET", clientHeaders: ["Authorization": "z", "X-Meeshy-Version": "9"],
            credential: .bearer("t"), body: nil, headers: nil
        )
        XCTAssertEqual(bearer.value(forHTTPHeaderField: "Authorization"), "Bearer t")
        XCTAssertEqual(bearer.value(forHTTPHeaderField: "X-Meeshy-Version"), "9")

        let anonymous = APIRequestBuilder.request(
            url: sampleURL, method: "GET", clientHeaders: [:], credential: .anonymousSession("a"),
            body: nil, headers: nil
        )
        XCTAssertEqual(anonymous.value(forHTTPHeaderField: "X-Session-Token"), "a")
        XCTAssertNil(anonymous.value(forHTTPHeaderField: "Authorization"))
    }

    func test_request_withoutBody_setsNoContentType_andNoHTTPBody() {
        let request = APIRequestBuilder.request(
            url: sampleURL, method: "GET", clientHeaders: [:], credential: nil, body: nil, headers: nil
        )
        XCTAssertNil(request.value(forHTTPHeaderField: "Content-Type"))
        XCTAssertNil(request.httpBody)
    }

    // MARK: - APIRetryPolicy

    func test_shouldRetry() {
        func decide(_ status: Int, _ attempt: Int, _ policy: MeeshyEndpointRetryPolicy = .standard,
                    daily: Bool = false, slow: Bool = false) -> Bool {
            APIRetryPolicy.shouldRetry(
                statusCode: status, attempt: attempt, retryPolicy: policy, hasDailyLimit: daily, hasSlowMode: slow
            )
        }
        XCTAssertTrue(decide(503, 0))
        XCTAssertTrue(decide(429, 2))
        XCTAssertFalse(decide(503, 3))
        XCTAssertFalse(decide(503, 0, .never))
        XCTAssertFalse(decide(429, 0, daily: true))
        XCTAssertFalse(decide(429, 0, slow: true))
        XCTAssertFalse(decide(500, 0))
    }

    func test_shouldRetry_communityAdditionBudget_isNeverReplayed() {
        let budget = Data(#"{"success":false,"error":"Trop d'ajouts","code":"COMMUNITY_ADDITION_BUDGET_EXCEEDED"}"#.utf8)
        let bare = Data(#"{"success":false,"error":"Too many requests"}"#.utf8)

        XCTAssertTrue(APIRetryPolicy.isNeverReplayed(statusCode: 429, data: budget))
        XCTAssertFalse(APIRetryPolicy.isNeverReplayed(statusCode: 429, data: bare))
        XCTAssertFalse(APIRetryPolicy.isNeverReplayed(statusCode: 503, data: budget))
        XCTAssertFalse(APIRetryPolicy.shouldRetry(
            statusCode: 429, attempt: 0, retryPolicy: .standard, hasDailyLimit: false, hasSlowMode: false,
            isNeverReplayed: true
        ))
    }

    func test_shouldRetry_identityLookupBudget_isNeverReplayed() {
        let budget = Data(#"{"success":false,"error":"Trop d'identités demandées","code":"IDENTITY_LOOKUP_BUDGET_EXCEEDED"}"#.utf8)

        XCTAssertEqual(PersonIdentitiesService.budgetRefusalCode, "IDENTITY_LOOKUP_BUDGET_EXCEEDED")
        XCTAssertTrue(APIRetryPolicy.isNeverReplayed(statusCode: 429, data: budget))
    }

    func test_delay() {
        XCTAssertEqual(APIRetryPolicy.delay(statusCode: 503, attempt: 1, retryAfter: "60"), 30)
        XCTAssertEqual(APIRetryPolicy.delay(statusCode: 503, attempt: 1, retryAfter: "2"), 5)
        XCTAssertEqual(APIRetryPolicy.delay(statusCode: 503, attempt: 2, retryAfter: "abc"), 10)
        XCTAssertEqual(APIRetryPolicy.delay(statusCode: 503, attempt: 3, retryAfter: nil), 20)
        XCTAssertNil(APIRetryPolicy.delay(statusCode: 503, attempt: 4, retryAfter: nil))
        XCTAssertNil(APIRetryPolicy.delay(statusCode: 404, attempt: 1, retryAfter: nil))
    }

    // MARK: - Une passerelle qui redémarre (#26657)

    func test_delay_ladderOutlastsARedeployment() throws {
        let waits = try (1...APIRetryPolicy.maxAttempts).map {
            try XCTUnwrap(APIRetryPolicy.delay(statusCode: 503, attempt: $0, retryAfter: "5"))
        }
        XCTAssertGreaterThanOrEqual(waits.reduce(0, +), 30, "la vidange dure 20 s, puis le nouveau conteneur démarre")
    }

    func test_delay_jitterOnlyAddsToTheAskedWait() {
        XCTAssertEqual(APIRetryPolicy.delay(statusCode: 429, attempt: 1, retryAfter: "20", jitter: 1), 24)
        XCTAssertEqual(APIRetryPolicy.delay(statusCode: 429, attempt: 1, retryAfter: "20", jitter: 0), 20)
        XCTAssertEqual(APIRetryPolicy.delay(statusCode: 429, attempt: 1, retryAfter: "20", jitter: -3), 20)
    }

    func test_delay_waitLongerThanAMinute_isNotReplayed() {
        XCTAssertNil(APIRetryPolicy.delay(statusCode: 429, attempt: 1, retryAfter: "900"), "le refus se dit tout de suite")
    }

    func test_delay_signedRefusal_keepsTheShortLadder() {
        func wait(_ attempt: Int) -> TimeInterval? {
            APIRetryPolicy.delay(statusCode: 503, attempt: attempt, retryAfter: nil, isSignedRefusal: true)
        }
        XCTAssertEqual(wait(1), 2)
        XCTAssertEqual(wait(2), 4)
        XCTAssertNil(wait(3))
    }

    func test_isSignedRefusal_onlyFromAStandingGateway() {
        let busy = Data(#"{"success":false,"error":"Réessayez dans un instant","code":"SOS_BUSY"}"#.utf8)
        let draining = Data(#"{"success":false,"error":"x","code":"SERVICE_SHUTTING_DOWN"}"#.utf8)
        XCTAssertTrue(APIRetryPolicy.isSignedRefusal(statusCode: 503, data: busy, retryAfter: nil))
        XCTAssertFalse(APIRetryPolicy.isSignedRefusal(statusCode: 503, data: busy, retryAfter: "5"))
        XCTAssertFalse(APIRetryPolicy.isSignedRefusal(statusCode: 503, data: draining, retryAfter: nil))
        XCTAssertFalse(APIRetryPolicy.isSignedRefusal(statusCode: 503, data: Data("no available server".utf8), retryAfter: nil))
        XCTAssertFalse(APIRetryPolicy.isSignedRefusal(statusCode: 429, data: busy, retryAfter: nil))
    }

    func test_isAlreadyReplayed_onlyWhatTheNetworkLayerReplays() {
        XCTAssertTrue(APIRetryPolicy.isAlreadyReplayed(MeeshyError.server(statusCode: 503, message: "")))
        XCTAssertTrue(APIRetryPolicy.isAlreadyReplayed(MeeshyError.server(statusCode: 429, message: "")))
        XCTAssertFalse(APIRetryPolicy.isAlreadyReplayed(MeeshyError.server(statusCode: 500, message: "")))
        XCTAssertFalse(APIRetryPolicy.isAlreadyReplayed(MeeshyError.network(.timeout)))
        XCTAssertFalse(APIRetryPolicy.isAlreadyReplayed(URLError(.timedOut)))
    }

    // MARK: - APIFailureVerdict

    func test_classify_426_withoutMessage() {
        let error = thrown(classify(status: 426))
        XCTAssertEqual(serverParts(error)?.status, 426)
        XCTAssertEqual(serverParts(error)?.message, "Mise a jour requise")
    }

    func test_classify_structuredRejection_carriesCodeAndField() {
        let verdict = classify(
            status: 422, body: #"{"error":"Pseudo pris","code":"USERNAME_TAKEN","field":"username"}"#,
            rejection: .structured
        )
        guard case MeeshyError.rejected(let rejection)? = thrown(verdict) else {
            return XCTFail("attendu .rejected, reçu \(verdict)")
        }
        XCTAssertEqual(rejection.statusCode, 422)
        XCTAssertEqual(rejection.code, "USERNAME_TAKEN")
        XCTAssertEqual(rejection.field, "username")
    }

    /// #14708 — un refus typé ne se lit comme une décision de la passerelle
    /// que s'il porte son enveloppe (`success: false`) : un intermédiaire peut
    /// servir un JSON qui ressemble au refus sans être elle.
    func test_classify_structuredRejection_saysWhetherTheGatewayEnvelopeServedIt() {
        let served = #"{"success":false,"error":"Introuvable","code":"CONVERSATION_NOT_FOUND"}"#
        let foreign = #"{"error":"Introuvable","code":"CONVERSATION_NOT_FOUND"}"#

        let verdicts = [served, foreign].map { body -> Bool? in
            guard case MeeshyError.rejected(let rejection)? = thrown(classify(status: 404, body: body, rejection: .structured))
            else { return nil }
            return rejection.isGatewayEnvelope
        }

        XCTAssertEqual(verdicts, [true, false])
    }

    func test_gatewayRefusal_requiresTheEnvelopeAndACode() {
        let served = Data(#"{"success":false,"error":"Refusé","code":"CONVERSATION_ACCESS_DENIED"}"#.utf8)
        let foreign = Data(#"{"error":"Refusé","code":"CONVERSATION_ACCESS_DENIED"}"#.utf8)

        XCTAssertEqual(APIRejection.gatewayRefusal(statusCode: 403, body: served)?.isGatewayEnvelope, true)
        XCTAssertNil(APIRejection.gatewayRefusal(statusCode: 403, body: foreign))
    }

    func test_classify_opaquePolicy_keepsA422AsAServerError() {
        let error = thrown(classify(status: 422, body: #"{"error":"Pseudo pris","code":"USERNAME_TAKEN"}"#))
        XCTAssertEqual(serverParts(error)?.status, 422)
        XCTAssertEqual(serverParts(error)?.message, "Pseudo pris")
    }

    /// #11379 — le refus du clair dans une conversation chiffrée (#11216) garde
    /// son code sur une adresse opaque : c'est lui qui interdit au client de
    /// rejouer le même clair par le socket puis par l'outbox.
    func test_classify_e2eePlaintextRefusal_keepsItsCodeOnAnOpaqueEndpoint() {
        let body = #"{"success":false,"error":"Conversation chiffrée","code":"E2EE_PLAINTEXT_REFUSED"}"#
        guard case MeeshyError.rejected(let rejection)? = thrown(classify(status: 400, body: body)) else {
            return XCTFail("attendu .rejected portant le code")
        }
        XCTAssertEqual(rejection.statusCode, 400)
        XCTAssertEqual(rejection.code, EndToEndSendGate.serverPlaintextRefusalCode)
        XCTAssertEqual(rejection.message, "Conversation chiffrée")
    }

    func test_classify_e2eeDevicesMismatch_carriesTheSesameGapOnAnOpaqueEndpoint() {
        let body = #"{"success":false,"error":"Liste d'appareils","code":"E2EE_DEVICES_MISMATCH","missing":[{"userId":"b","deviceId":2}],"extra":[],"stale":[{"userId":"b","deviceId":1}]}"#
        guard case MeeshyError.rejected(let rejection)? = thrown(classify(status: 409, body: body)) else {
            return XCTFail("un 409 Sesame garde son écart sur toute adresse")
        }
        XCTAssertEqual(rejection.code, "E2EE_DEVICES_MISMATCH")
        XCTAssertEqual(rejection.e2eeMismatch, E2EEDevicesMismatch(
            missing: [E2EEDeviceRef(userId: "b", deviceId: 2)], extra: [], stale: [E2EEDeviceRef(userId: "b", deviceId: 1)]
        ))
    }

    func test_classify_participantWithoutDevice_onTheOpaqueEncryptionRoute_carriesTheMembersWithoutDevice() {
        let body = #"{"success":false,"error":"End-to-end encryption needs an encrypting device for every member","code":"E2EE_PARTICIPANT_WITHOUT_DEVICE","withoutDeviceUserIds":["b"]}"#
        guard case MeeshyError.rejected(let rejection)? = thrown(classify(status: 409, body: body)) else {
            return XCTFail("le refus de bascule sans appareil garde son code sur toute adresse (#20073)")
        }
        XCTAssertEqual(rejection.code, E2EEErrorCode.participantWithoutDevice)
        XCTAssertEqual(rejection.withoutDeviceUserIds, ["b"])
        XCTAssertEqual(MeeshyError.rejected(rejection).e2eeCode, E2EEErrorCode.participantWithoutDevice)
    }

    func test_classify_participantWithoutDevice_onCreation_withoutNamedMembers_keepsItsCode() {
        let body = #"{"success":false,"error":"End-to-end encryption needs an encrypting device","code":"E2EE_PARTICIPANT_WITHOUT_DEVICE"}"#
        guard case MeeshyError.rejected(let rejection)? = thrown(classify(status: 409, body: body)) else {
            return XCTFail("la création d'un direct e2ee refusée garde son code, même sans membres nommés")
        }
        XCTAssertEqual(rejection.code, E2EEErrorCode.participantWithoutDevice)
        XCTAssertEqual(rejection.withoutDeviceUserIds, [])
    }

    func test_classify_e2eeDeviceNotBound_isATypedRefusal_notASessionFailure() {
        let body = #"{"success":false,"error":"Appareil non lié","code":"E2EE_DEVICE_NOT_BOUND"}"#
        let error = thrown(classify(status: 403, body: body))
        XCTAssertEqual(error?.e2eeCode, "E2EE_DEVICE_NOT_BOUND")
    }

    func test_classify_aForbiddenWithAnE2EECode_onAStructuredEndpoint_stillSurfacesTheCode() {
        let body = #"{"success":false,"error":"Clés interdites","code":"E2EE_KEYS_FORBIDDEN"}"#
        XCTAssertEqual(thrown(classify(status: 403, body: body, rejection: .structured))?.e2eeCode, "E2EE_KEYS_FORBIDDEN")
    }

    func test_classify_opaquePolicy_anyOther400Code_staysAServerError() {
        let error = thrown(classify(status: 400, body: #"{"error":"Validation error","code":"VALIDATION_ERROR"}"#))
        XCTAssertEqual(serverParts(error)?.status, 400)
    }

    func test_classify_403_forwardsTheBody() {
        let body = #"{"error":"Refusé","code":"CONSENT_REQUIRED"}"#
        guard case MeeshyError.forbidden(let reason, let forwarded)? = thrown(classify(status: 403, body: body, rejection: .structured)) else {
            return XCTFail("attendu .forbidden")
        }
        XCTAssertEqual(reason, "Refusé")
        XCTAssertEqual(forwarded, Data(body.utf8))
    }

    func test_classify_401_onCredentialsEndpoint_surfacesTheServerMessage() {
        let verdict = classify(status: 401, body: #"{"error":"Mot de passe incorrect"}"#, authKind: .credentials)
        guard case MeeshyError.auth(let authError)? = thrown(verdict),
              case .invalidCredentialsWithMessage(let message) = authError else {
            return XCTFail("attendu .invalidCredentialsWithMessage, reçu \(verdict)")
        }
        XCTAssertEqual(message, "Mot de passe incorrect")
    }

    func test_classify_401_onBearerEndpoint_isUnauthorized() {
        guard case .unauthorized = classify(status: 401, authKind: .bearer) else {
            return XCTFail("un 401 sur une route à jeton se décide ailleurs")
        }
        guard case .unauthorized = classify(status: 401, authKind: .none) else {
            return XCTFail("un 401 sur une route sans identité se décide ailleurs")
        }
    }

    func test_classify_429_dailyLimit_isRejectedWithCodeResetAndLimit() {
        let body = #"{"code":"DAILY_REACTION_LIMIT","resetAt":"2026-10-20T10:00:00.000Z","limit":100}"#
        guard case MeeshyError.rejected(let rejection)? = thrown(classify(status: 429, body: body)) else {
            return XCTFail("attendu .rejected")
        }
        XCTAssertEqual(rejection.statusCode, 429)
        XCTAssertEqual(rejection.code, "DAILY_REACTION_LIMIT")
        XCTAssertEqual(rejection.limit, 100)
        XCTAssertNotNil(rejection.resetAt)
    }

    func test_classify_429_communityAdditionBudget_isRejectedWithItsCode() {
        let body = #"{"success":false,"error":"Trop d'ajouts pour l'instant","code":"COMMUNITY_ADDITION_BUDGET_EXCEEDED"}"#
        guard case MeeshyError.rejected(let rejection)? = thrown(classify(status: 429, body: body)) else {
            return XCTFail("le refus du budget d'ajouts doit garder son code")
        }
        XCTAssertEqual(rejection.statusCode, 429)
        XCTAssertEqual(rejection.code, CommunityAdditionBudget.refusalCode)
    }

    func test_classify_409_communityAdditionTooMany_keepsItsCodeAndLimit_onAnOpaqueAddress() {
        let body = #"{"success":false,"error":"Un même geste ne peut pas ajouter plus de 30 personnes","code":"COMMUNITY_ADDITION_TOO_MANY_ENTRANTS","limit":30}"#
        guard case MeeshyError.rejected(let rejection)? = thrown(classify(status: 409, body: body)) else {
            return XCTFail("le refus d'un geste trop gros doit garder son code et son plafond (#22208)")
        }
        XCTAssertEqual(rejection.statusCode, 409)
        XCTAssertEqual(rejection.code, CommunityAdditionBudget.tooManyCode)
        XCTAssertEqual(rejection.limit, 30)
    }

    func test_classify_409_otherCode_onAnOpaqueAddress_staysAServerError() {
        let body = #"{"success":false,"error":"Identifiant déjà pris","code":"IDENTIFIER_TAKEN"}"#
        XCTAssertEqual(serverParts(thrown(classify(status: 409, body: body)))?.status, 409)
    }

    func test_classify_bare429_isTooManyRequests() {
        let error = thrown(classify(status: 429))
        XCTAssertEqual(serverParts(error)?.status, 429)
        XCTAssertEqual(serverParts(error)?.message, "Trop de requetes")
    }

    func test_classify_5xx_andDefault() {
        XCTAssertEqual(serverParts(thrown(classify(status: 503)))?.message, "Erreur serveur")
        XCTAssertEqual(serverParts(thrown(classify(status: 404, body: #"{"error":"x"}"#)))?.message, "x")
        XCTAssertEqual(serverParts(thrown(classify(status: 404)))?.message, "Erreur inconnue")
        XCTAssertEqual(serverParts(thrown(classify(status: 404, body: #"{"message":"m","error":"e"}"#)))?.message, "m")
    }

    // MARK: - UnauthorizedStep

    func test_unauthorizedStep() {
        XCTAssertEqual(UnauthorizedStep.decide(presentsBearer: false, authKind: .bearer), .sessionExpired)
        XCTAssertEqual(UnauthorizedStep.decide(presentsBearer: true, authKind: .none), .expireSession)
        XCTAssertEqual(UnauthorizedStep.decide(presentsBearer: true, authKind: .credentials), .expireSession)
        XCTAssertEqual(UnauthorizedStep.decide(presentsBearer: true, authKind: .bearer), .refreshAndReplay)
    }

    // MARK: - APIRefreshedVerdict

    func test_refreshedVerdict() {
        let decoder = MeeshyCoders.decoder(.api)
        guard case .success = APIRefreshedVerdict.classify(statusCode: 204, data: Data(), decoder: decoder) else {
            return XCTFail("un 2xx est un succès")
        }
        guard case .sessionExpired = APIRefreshedVerdict.classify(statusCode: 401, data: Data(), decoder: decoder) else {
            return XCTFail("un second 401 est une session expirée")
        }
        let withMessage = APIRefreshedVerdict.classify(
            statusCode: 500, data: Data(#"{"error":"boom"}"#.utf8), decoder: decoder
        )
        guard case .thrown(let first) = withMessage else { return XCTFail("attendu .thrown") }
        XCTAssertEqual(serverParts(first)?.status, 500)
        XCTAssertEqual(serverParts(first)?.message, "boom")
        let bare = APIRefreshedVerdict.classify(statusCode: 500, data: Data(), decoder: decoder)
        guard case .thrown(let second) = bare else { return XCTFail("attendu .thrown") }
        XCTAssertEqual(serverParts(second)?.message, "Erreur après rafraichissement")
        let absent = APIRefreshedVerdict.classify(statusCode: 404, data: Data("404 page not found".utf8), decoder: decoder)
        guard case .thrown(.network(.serverUnreachable)) = absent else { return XCTFail("attendu .serverUnreachable") }
    }

    // MARK: - APIFailureMapping

    func test_normalize_urlErrors() {
        func network(_ code: URLError.Code) -> NetworkError? {
            guard case MeeshyError.network(let value)? = APIFailureMapping.normalize(URLError(code)) as? MeeshyError else { return nil }
            return value
        }
        guard case .timeout? = network(.timedOut) else { return XCTFail("timedOut") }
        guard case .serverUnreachable? = network(.cannotFindHost) else { return XCTFail("cannotFindHost") }
        guard case .serverUnreachable? = network(.dnsLookupFailed) else { return XCTFail("dnsLookupFailed") }
        guard case .noConnection? = network(.notConnectedToInternet) else { return XCTFail("notConnected") }
        guard case .noConnection? = network(.badURL) else { return XCTFail("badURL") }
    }

    func test_normalize_passesThroughCancellationAndMeeshyErrors() {
        XCTAssertTrue(APIFailureMapping.normalize(CancellationError()) is CancellationError)
        let kept = APIFailureMapping.normalize(MeeshyError.server(statusCode: 418, message: "tea"))
        XCTAssertEqual(serverParts(kept)?.message, "tea")
    }

    func test_normalize_unknownErrorBecomesUnknown() {
        let wrapped = APIFailureMapping.normalize(NSError(domain: "x", code: 1))
        guard case MeeshyError.unknown? = wrapped as? MeeshyError else { return XCTFail("attendu .unknown") }
    }

    func test_normalize_decodingError_describesThePath() {
        let context = DecodingError.Context(codingPath: [], debugDescription: "d")
        let mapped = APIFailureMapping.normalize(DecodingError.keyNotFound(AnyCodingKey("id"), context))
        XCTAssertEqual(serverParts(mapped)?.status, 0)
        XCTAssertTrue(serverParts(mapped)?.message.hasPrefix("Erreur de decodage: Key 'id' not found at path") == true)
    }

    // MARK: - Le refus de la passerelle, distinct de celui d'un intermédiaire (#14693)

    func test_typedRefusals_keepsTheAddressAndItsPolicies_andTypesTheRefusals() {
        let base = ConversationsEndpoint.byId(id: "conv1")
        let typed = TypedRefusals(base)

        XCTAssertEqual(typed.path, base.path)
        XCTAssertEqual(typed.authKind, base.authKind)
        XCTAssertEqual(typed.retryPolicy, base.retryPolicy)
        XCTAssertEqual(typed.rejectionPolicy, .structured)
    }

    /// #26629 — la passerelle signe tous ses refus en JSON. Un 404 ou un 503 en
    /// texte vient du proxy qui ne la trouve plus, le temps d'un redémarrage.
    func test_classify_anAnswerTheGatewayDidNotSign_saysTheServerIsUnreachable() {
        for policy in [MeeshyEndpointRejectionPolicy.opaque, .structured] {
            for (status, body) in [(404, "404 page not found"), (404, ""), (404, "<html>404</html>"), (503, "no available server")] {
                guard case MeeshyError.network(.serverUnreachable)? = thrown(classify(status: status, body: body, rejection: policy)) else {
                    XCTFail("attendu .serverUnreachable pour \(status) « \(body) » (\(policy))")
                    continue
                }
            }
        }
    }

    /// Une route inconnue de la passerelle reste son verdict : elle est signée.
    func test_classify_theGatewaysOwnUnknownRoute_staysA404() {
        let body = #"{"message":"Route GET:/x not found","error":"Not Found","statusCode":404}"#
        XCTAssertEqual(serverParts(thrown(classify(status: 404, body: body)))?.status, 404)
    }

    /// Un proxy qui juge un corps trop lourd le rejugera : ce refus reste définitif.
    func test_classify_anotherUnsignedRefusal_keepsItsStatus() {
        XCTAssertEqual(serverParts(thrown(classify(status: 413, body: "Request Entity Too Large")))?.status, 413)
    }

    func test_classify_structured404_fromTheGateway_carriesItsCode() {
        let body = #"{"success":false,"error":"Conversation introuvable","code":"CONVERSATION_NOT_FOUND"}"#
        guard case MeeshyError.rejected(let rejection)? = thrown(classify(status: 404, body: body, rejection: .structured)) else {
            return XCTFail("attendu .rejected")
        }
        XCTAssertEqual(rejection.code, "CONVERSATION_NOT_FOUND")
    }

    func test_gatewayRefusal_readsOnlyTheGatewayEnvelope() {
        let gateway = Data(#"{"success":false,"error":"Refusé","code":"CONVERSATION_ACCESS_DENIED"}"#.utf8)
        XCTAssertEqual(APIRejection.gatewayRefusal(statusCode: 403, body: gateway)?.code, "CONVERSATION_ACCESS_DENIED")
        XCTAssertEqual(APIRejection.gatewayRefusal(statusCode: 403, body: gateway)?.statusCode, 403)

        XCTAssertNil(APIRejection.gatewayRefusal(statusCode: 403, body: nil))
        XCTAssertNil(APIRejection.gatewayRefusal(statusCode: 403, body: Data("<html>Forbidden</html>".utf8)), "un proxy")
        XCTAssertNil(APIRejection.gatewayRefusal(statusCode: 403, body: Data(#"{"code":"CONVERSATION_ACCESS_DENIED"}"#.utf8)),
                     "sans `success: false`, ce n'est pas l'enveloppe de la passerelle")
        XCTAssertNil(APIRejection.gatewayRefusal(statusCode: 403, body: Data(#"{"success":false,"error":"Refusé"}"#.utf8)),
                     "sans code, le refus ne dit rien de machine")
    }
}

private struct AnyCodingKey: CodingKey {
    let stringValue: String
    let intValue: Int? = nil
    init(_ value: String) { stringValue = value }
    init?(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { return nil }
}
