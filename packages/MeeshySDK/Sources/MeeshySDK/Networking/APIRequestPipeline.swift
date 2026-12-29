import Foundation

// Les DÉCISIONS du pipeline de `APIClient`, sorties de `performRequestWithHeaders`
// (LOT-15) : chaque type répond à UNE question, sans état, sans réseau, donc
// éprouvable sans `URLSession`. La coque `APIClient+Perform.swift` ne fait plus
// qu'enchaîner et émettre les signaux.

struct APIErrorBody: Decodable {
    let message: String?
    let error: String?

    var served: String? { message ?? error }
}

// MARK: - Ce que l'on construit

enum APIRequestBuilder {

    static func url(urlString: String, queryItems: [URLQueryItem]?) throws -> URL {
        guard var components = URLComponents(string: urlString),
              !APIClient.containsEmptyPathSegment(components.path) else {
            throw MeeshyError.server(statusCode: 0, message: "URL invalide")
        }
        if let queryItems, !queryItems.isEmpty {
            components.queryItems = queryItems
            // `URLComponents` laisse le « + » tel quel, et un serveur le lit comme une espace (#26656).
            components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        }
        guard let url = components.url else {
            throw MeeshyError.server(statusCode: 0, message: "URL invalide")
        }
        return url
    }

    /// L'ordre d'écriture EST le contrat : le dernier `setValue` gagne, donc
    /// l'identité d'appareil cède à l'identité de requête, qui cède au type de
    /// contenu, que l'appelant peut encore écraser (`X-Client-Mutation-Id`).
    ///
    /// Aucun `Accept-Encoding` ici : URLSession l'annonce seul et décompresse
    /// seul — le poser à la main le fait basculer en décompression manuelle.
    static func request(
        url: URL,
        method: String,
        clientHeaders: [String: String],
        credential: MeeshyRequestCredential?,
        body: Data?,
        headers: [String: String]?
    ) -> URLRequest {
        var urlRequest = URLRequest(url: url)
        urlRequest.httpMethod = method
        for (key, value) in clientHeaders {
            urlRequest.setValue(value, forHTTPHeaderField: key)
        }
        if let credential {
            urlRequest.setValue(credential.value, forHTTPHeaderField: credential.header)
        }
        if let body {
            urlRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
            urlRequest.httpBody = body
        }
        for (key, value) in headers ?? [:] {
            urlRequest.setValue(value, forHTTPHeaderField: key)
        }
        return urlRequest
    }
}

// MARK: - Ce que l'on rejoue

/// Miroir de `RetryDecision` (Android) : un redéploiement de la passerelle dure 30 à 50 s (#26657). Elle se vide en
/// répondant `503` avec `Retry-After: 5`, puis le nouveau conteneur démarre derrière le routeur.
enum APIRetryPolicy {
    /// L'attente avant chaque rejeu, quand la passerelle s'absente ou freine.
    static let outageLadder: [TimeInterval] = [5, 10, 20]
    /// Un `503` SIGNÉ sans consigne d'attente (`SOS_BUSY`, `KERNEL_UNAVAILABLE`) vient d'une passerelle debout : un
    /// verrou se libère en un instant, et une fonction absente se dit vite.
    static let signedRefusalLadder: [TimeInterval] = [2, 4]
    static let maxAttempts = outageLadder.count
    static let retryableStatusCodes: Set<Int> = [429, 503]
    static let retryAfterCeiling: TimeInterval = 30
    /// Au-delà, aucun rejeu n'aboutirait : le refus se dit tout de suite.
    static let longestAcceptedRetryAfter: TimeInterval = 60
    /// La gigue s'AJOUTE à l'attente : personne ne revient avant l'heure que la passerelle a dite.
    static let jitterShare = 0.2
    static let drainingCode = "SERVICE_SHUTTING_DOWN"

    /// Une limite QUOTIDIENNE de gestes (429 `DAILY_*`) tient jusqu'à `resetAt`,
    /// et le mode lent des nouveaux comptes se DIT à l'auteur : ni l'un ni
    /// l'autre ne se rejoue en silence.
    static func shouldRetry(
        statusCode: Int,
        attempt: Int,
        retryPolicy: MeeshyEndpointRetryPolicy,
        hasDailyLimit: Bool,
        hasSlowMode: Bool,
        isNeverReplayed: Bool = false
    ) -> Bool {
        retryPolicy == .standard
            && !hasDailyLimit
            && !hasSlowMode
            && !isNeverReplayed
            && retryableStatusCodes.contains(statusCode)
            && attempt < maxAttempts
    }

    /// Les 429 qui se DISENT à l'auteur sans être rejoués, lus par leur code
    /// machine : le budget d'ajouts sans accord d'une communauté (#19812, #20664) et
    /// le budget de résolution d'identités par lot (#23280, #23291).
    /// Rejouer n'y gagnerait rien — le `Retry-After` se compte en minutes ou en heures —
    /// et ferait attendre jusqu'à une minute avant de dire non.
    static let neverReplayed429Codes: Set<String> = [
        CommunityAdditionBudget.refusalCode,
        PersonIdentitiesService.budgetRefusalCode
    ]

    static func neverReplayedCode(statusCode: Int, data: Data) -> String? {
        guard statusCode == 429,
              let code = (try? JSONDecoder().decode(APIRejectionEnvelope.self, from: data))?.code,
              neverReplayed429Codes.contains(code) else { return nil }
        return code
    }

    static func isNeverReplayed(statusCode: Int, data: Data) -> Bool {
        neverReplayedCode(statusCode: statusCode, data: data) != nil
    }

    static func isSignedRefusal(statusCode: Int, data: Data, retryAfter: String?) -> Bool {
        guard statusCode == 503, retryAfter == nil,
              let code = (try? JSONDecoder().decode(APIRejectionEnvelope.self, from: data))?.code else { return false }
        return code != drainingCode
    }

    /// L'attente avant le rejeu numéro `attempt` (1 pour le premier), ou `nil` quand on ne rejoue plus : le barreau de
    /// l'échelle, ou `Retry-After` s'il demande davantage, plus la gigue (`jitter`, de 0 à 1).
    static func delay(
        statusCode: Int, attempt: Int, retryAfter: String?, isSignedRefusal: Bool = false, jitter: Double = 0
    ) -> TimeInterval? {
        let ladder = isSignedRefusal ? signedRefusalLadder : outageLadder
        let served = retryAfter.flatMap { Double($0) } ?? 0
        guard retryableStatusCodes.contains(statusCode), ladder.indices.contains(attempt - 1),
              served <= longestAcceptedRetryAfter else { return nil }
        let wait = max(ladder[attempt - 1], min(served, retryAfterCeiling))
        return wait + wait * jitterShare * min(max(jitter, 0), 1)
    }

    /// Un refus que la couche réseau a déjà rejoué : l'appelant qui a sa propre boucle ne le multiplie pas.
    static func isAlreadyReplayed(_ error: Error) -> Bool {
        guard case MeeshyError.server(let statusCode, _) = error else { return false }
        return retryableStatusCodes.contains(statusCode)
    }
}

// MARK: - Qui a répondu

/// #26629 — la passerelle signe tous ses refus d'un objet JSON, sa route
/// inconnue comprise. Pendant qu'elle redémarre, le proxy répond à sa place en
/// texte : 404 quand il a perdu sa route, 503 quand il n'a aucun serveur. Lu comme
/// un refus, ce 404 abandonnait l'écriture en attente et supprimait son vocal ;
/// c'est une panne de transport, que la file diffère sans compter d'essai.
/// 502 et 504 restent des pannes comptées : la passerelle a pu recevoir la demande.
enum APIGatewayAbsence {
    private static let absentStatuses: Set<Int> = [404, 503]

    static func isAnswered(statusCode: Int, data: Data) -> Bool {
        absentStatuses.contains(statusCode) && !isSigned(data)
    }

    static func isSigned(_ data: Data) -> Bool {
        (try? JSONSerialization.jsonObject(with: data)) is [String: Any]
    }
}

// MARK: - Ce que l'on lève

enum APIFailureVerdict {
    case unauthorized
    case thrown(MeeshyError)

    /// L'ORDRE est le contrat : passerelle absente (rien n'a été décidé) → 426 (le gateway refuse ce BINAIRE) → refus
    /// chiffrés et plafond d'ajouts d'une communauté, gardés sur toute adresse →
    /// refus structuré, réservé aux adresses qui le déclarent et fermé aux trois codes
    /// que d'autres mécanismes consomment (401, 403, 429) → 401 → 403 → mode
    /// lent → limite du jour → 429 → 5xx → défaut.
    static func classify(
        statusCode: Int,
        data: Data,
        authKind: MeeshyEndpointAuthKind,
        rejectionPolicy: MeeshyEndpointRejectionPolicy,
        dailyLimit: DailyGestureLimit?,
        slowMode: NewcomerSlowMode?,
        decoder: JSONDecoder
    ) -> APIFailureVerdict {
        if APIGatewayAbsence.isAnswered(statusCode: statusCode, data: data) {
            return .thrown(.network(.serverUnreachable))
        }
        let message = (try? decoder.decode(APIErrorBody.self, from: data))?.served
        if statusCode == 426 {
            return .thrown(.server(statusCode: 426, message: message ?? "Mise a jour requise"))
        }
        if statusCode == 400, let refusal = endToEndPlaintextRefusal(data: data, message: message, decoder: decoder) {
            return .thrown(.rejected(refusal))
        }
        if let refusal = endToEndRelayRefusal(statusCode: statusCode, data: data, message: message, decoder: decoder) {
            return .thrown(.rejected(refusal))
        }
        if let refusal = communityAdditionCeilingRefusal(statusCode: statusCode, data: data, message: message, decoder: decoder) {
            return .thrown(.rejected(refusal))
        }
        if authKind == .credentials,
           let refusal = credentialRefusal(statusCode: statusCode, data: data, message: message, decoder: decoder) {
            return .thrown(.rejected(refusal))
        }
        if rejectionPolicy == .structured, (400...499).contains(statusCode), ![401, 403, 429].contains(statusCode) {
            return .thrown(structuredRejection(statusCode: statusCode, data: data, message: message, decoder: decoder))
        }
        if statusCode == 401 {
            return unauthorized(authKind: authKind, message: message)
        }
        if statusCode == 403 {
            return .thrown(.forbidden(reason: message, body: data))
        }
        return .thrown(throttledOrServerError(
            statusCode: statusCode, message: message, dailyLimit: dailyLimit, slowMode: slowMode,
            neverReplayedCode: APIRetryPolicy.neverReplayedCode(statusCode: statusCode, data: data)
        ))
    }

    /// #11379 — le refus d'un clair dans une conversation chiffrée (#11216)
    /// garde son code sur TOUTE adresse : sans lui, le client lit un 400 opaque
    /// et rejoue le même clair par le socket, puis par l'outbox.
    private static func endToEndPlaintextRefusal(data: Data, message: String?, decoder: JSONDecoder) -> APIRejection? {
        guard let envelope = try? decoder.decode(APIRejectionEnvelope.self, from: data),
              envelope.code == EndToEndSendGate.serverPlaintextRefusalCode else { return nil }
        return APIRejection(statusCode: 400, code: envelope.code, message: message ?? "Erreur inconnue")
    }

    /// #3707 — le refus d'un envoi libsignal (409 Sesame et son écart, 403
    /// appareil non lié, 400 client périmé) garde son code sur TOUTE adresse :
    /// l'envoi doit savoir rechiffrer pour les bons appareils, jamais rejouer.
    /// Le 409 d'une bascule de régime ou d'une création de direct refusée
    /// (#20073) aussi : l'écran dit qui n'a pas d'appareil chiffrant.
    private static func endToEndRelayRefusal(statusCode: Int, data: Data, message: String?, decoder: JSONDecoder) -> APIRejection? {
        guard [400, 403, 409].contains(statusCode),
              let envelope = try? decoder.decode(APIRejectionEnvelope.self, from: data),
              let code = envelope.code,
              E2EEErrorCode.relayRefusals.contains(code) || (statusCode == 409 && E2EEErrorCode.regimeRefusals.contains(code))
        else { return nil }
        return envelope.rejection(statusCode: statusCode, fallbackMessage: message ?? "Envoi chiffré refusé")
    }

    /// #22208 — le refus d'un geste plus gros que le plafond d'ajouts d'une
    /// communauté (#20704) garde son code ET son plafond sur TOUTE adresse :
    /// réglages, rattachement d'un salon et création d'un salon passent par des
    /// adresses opaques, où un 409 ne serait qu'une phrase française.
    private static func communityAdditionCeilingRefusal(
        statusCode: Int, data: Data, message: String?, decoder: JSONDecoder
    ) -> APIRejection? {
        guard statusCode == 409,
              let envelope = try? decoder.decode(APIRejectionEnvelope.self, from: data),
              envelope.code == CommunityAdditionBudget.tooManyCode else { return nil }
        return envelope.rejection(statusCode: 409, fallbackMessage: message ?? "Erreur inconnue")
    }

    /// #25978, #25979 — sur une route d'identification, le compte VERROUILLÉ
    /// (423 `USER_LOCKED`, avec sa date de fin) et le compte SANS MOT DE PASSE
    /// (401 `PASSWORD_NOT_SET`) gardent leur code : l'écran dit quand
    /// réessayer, ou offre le lien de connexion, au lieu de la phrase brute de
    /// la passerelle. Tout autre 401 reste « identifiants invalides ».
    private static func credentialRefusal(
        statusCode: Int, data: Data, message: String?, decoder: JSONDecoder
    ) -> APIRejection? {
        let envelope = try? decoder.decode(APIRejectionEnvelope.self, from: data)
        let code = envelope?.code
        guard statusCode == 423 || code == LoginRefusal.lockedCode || code == LoginRefusal.passwordNotSetCode else {
            return nil
        }
        let fallback = message ?? "Connexion refusee"
        return envelope?.rejection(statusCode: statusCode, fallbackMessage: fallback)
            ?? APIRejection(statusCode: statusCode, code: LoginRefusal.lockedCode, message: fallback)
    }

    private static func structuredRejection(
        statusCode: Int, data: Data, message: String?, decoder: JSONDecoder
    ) -> MeeshyError {
        let envelope = try? decoder.decode(APIRejectionEnvelope.self, from: data)
        return .rejected(
            envelope?.rejection(statusCode: statusCode, fallbackMessage: message ?? "Erreur inconnue")
                ?? APIRejection(statusCode: statusCode, message: message ?? "Erreur inconnue")
        )
    }

    private static func unauthorized(authKind: MeeshyEndpointAuthKind, message: String?) -> APIFailureVerdict {
        guard case .invalidCredentials(let reason) = APIClient.mapUnauthorized(authKind: authKind, serverMessage: message) else {
            return .unauthorized
        }
        return .thrown(.auth(.invalidCredentialsWithMessage(reason)))
    }

    private static func throttledOrServerError(
        statusCode: Int, message: String?, dailyLimit: DailyGestureLimit?, slowMode: NewcomerSlowMode?,
        neverReplayedCode: String?
    ) -> MeeshyError {
        if let slowMode {
            return .rejected(slowMode.rejection(message: message))
        }
        if let dailyLimit {
            return .rejected(APIRejection(
                statusCode: 429, code: dailyLimit.gesture.rawValue, message: message ?? "Limite du jour atteinte",
                resetAt: dailyLimit.resetAt, limit: dailyLimit.limit))
        }
        if let neverReplayedCode {
            return .rejected(APIRejection(statusCode: 429, code: neverReplayedCode, message: message ?? "Trop de requetes"))
        }
        if statusCode == 429 {
            return .server(statusCode: 429, message: "Trop de requetes")
        }
        if statusCode >= 500 {
            return .server(statusCode: statusCode, message: message ?? "Erreur serveur")
        }
        return .server(statusCode: statusCode, message: message ?? "Erreur inconnue")
    }
}

// MARK: - Ce que l'on fait d'un 401

/// Le 401 d'une porte qui admet aussi un visiteur (`POST /social/events`, #26654). Elle n'en rend jamais : le compte dont
/// elle n'admet plus la session y passe pour un visiteur sans clé, refusé en 400. Sous un jeton de compte, ce refus parle
/// donc de la session ; pris pour un lot invalide, il faisait jeter tout ce qui avait été vu.
enum UnadmittedSession {
    static let servedReason = "Missing or invalid session key"

    static func isServed(statusCode: Int, data: Data, decoder: JSONDecoder) -> Bool {
        guard statusCode == 400 else { return false }
        return (try? decoder.decode(APIErrorBody.self, from: data))?.error == servedReason
    }
}

enum UnauthorizedStep: Equatable {
    /// Aucun jeton de compte présenté : aucune session à rafraîchir, surtout pas
    /// celle du compte actif au moment de la réponse (#10904).
    case sessionExpired
    /// Un jeton présenté sur une route qui ne rafraîchit pas : la session se termine.
    case expireSession
    case refreshAndReplay

    static func decide(presentsBearer: Bool, authKind: MeeshyEndpointAuthKind) -> UnauthorizedStep {
        guard presentsBearer else { return .sessionExpired }
        return authKind == .bearer ? .refreshAndReplay : .expireSession
    }
}

enum APIRefreshedVerdict {
    case success
    case sessionExpired
    case thrown(MeeshyError)

    static func classify(statusCode: Int, data: Data, decoder: JSONDecoder) -> APIRefreshedVerdict {
        if (200...299).contains(statusCode) { return .success }
        if statusCode == 401 { return .sessionExpired }
        if APIGatewayAbsence.isAnswered(statusCode: statusCode, data: data) { return .thrown(.network(.serverUnreachable)) }
        // Rejouée une fois, pas davantage. La session reste ouverte : seul un vrai 401 la ferme.
        if UnadmittedSession.isServed(statusCode: statusCode, data: data, decoder: decoder) { return .thrown(.auth(.sessionExpired)) }
        let message = (try? decoder.decode(APIErrorBody.self, from: data))?.served
        return .thrown(.server(statusCode: statusCode, message: message ?? "Erreur après rafraichissement"))
    }
}

// MARK: - Ce que l'appelant reçoit

enum APIFailureMapping {

    static func normalize(_ error: Error) -> any Error {
        switch error {
        case is MeeshyError, is CancellationError:
            return error
        case let decoding as DecodingError:
            return MeeshyError.server(statusCode: 0, message: describe(decoding))
        case let urlError as URLError:
            return MeeshyError.network(network(for: urlError))
        default:
            return MeeshyError.unknown(error)
        }
    }

    private static func network(for error: URLError) -> NetworkError {
        switch error.code {
        case .timedOut:
            return .timeout
        case .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed:
            return .serverUnreachable
        default:
            return .noConnection
        }
    }

    static func describe(_ error: DecodingError) -> String {
        let prefix = "Erreur de decodage: "
        switch error {
        case .typeMismatch(let type, let context):
            return prefix + "Type mismatch for type \(type) at path \(path(of: context))"
        case .valueNotFound(let type, let context):
            return prefix + "Value not found for type \(type) at path \(path(of: context))"
        case .keyNotFound(let key, let context):
            return prefix + "Key '\(key.stringValue)' not found at path \(path(of: context))"
        case .dataCorrupted(let context):
            return prefix + "Data corrupted at path \(path(of: context)) - \(context.debugDescription)"
        @unknown default:
            return prefix + error.localizedDescription
        }
    }

    private static func path(of context: DecodingError.Context) -> String {
        context.codingPath.map { $0.stringValue }.joined(separator: ".")
    }
}
