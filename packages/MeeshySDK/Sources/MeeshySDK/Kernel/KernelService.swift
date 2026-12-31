import Foundation
import MeeshyCore
import os

// MARK: - Contrat OPAQUE

/// Le client OPAQUE (RFC 9807). L'implémentation native vit dans le paquet
/// `KernelOpaque` (Rust opaque-ke via UniFFI) ; l'app la branche ici. Tant
/// qu'aucune n'est branchée, le Kernel se déclare indisponible.
public protocol KernelOpaqueClient: Sendable {
    func startRegistration(code: String) async throws -> (state: String, request: String)
    func finishRegistration(code: String, state: String, response: String) async throws -> (record: String, exportKey: String)
    func startLogin(code: String) async throws -> (state: String, request: String)
    /// `nil` quand le code est faux.
    func finishLogin(code: String, state: String, response: String) async throws -> (finishRequest: String, exportKey: String)?
}

// MARK: - Contrat du service

/// Les appels du Kernel dont l'orchestration de l'app a besoin. `KernelService`
/// en est l'implémentation ; les témoins de l'app en injectent une doublure.
public protocol KernelServiceProviding: Sendable {
    func status() async throws -> KernelStatus
    func setupStart(registrationRequest: String) async throws -> KernelSetupStarted
    /// `origin` : le jeton aléatoire de cette action, que la passerelle rend dans `kernel:state` (écho reconnu).
    /// `epoch` : celle que `setupStart` a rendue, telle quelle. Un Kernel effacé ou recréé entre-temps refuse alors la création.
    /// `proof` : le code a ouvert une fois (#26067) ; `nil` face à une passerelle qui ne sait pas l'essayer.
    func setupFinish(_ proposal: KernelSetupProposal, origin: String?, proof: KernelCodeProof?) async throws -> KernelSessionGrant
    /// L'ouverture d'essai : rien n'est posé ni compté. `nil` : cette passerelle ne la connaît pas encore.
    func setupTrial(_ proposal: KernelSetupProposal, startLoginRequest: String) async throws -> KernelCodeTrial?
    func codeTrial(target: String, mode: KernelCategoryMode, registrationRecord: String, wrappedKey: String,
                   startLoginRequest: String, session: String) async throws -> KernelCodeTrial?
    func unlockStart(target: String, startLoginRequest: String, session: String?) async throws -> KernelService.UnlockStarted
    func unlockFinish(loginId: String, finishLoginRequest: String, session: String?) async throws -> KernelSessionGrant
    func unlockAbort(loginId: String) async -> KernelServiceError
    /// Les mêmes, avec la position que l'appareil connaît déjà ; `nil` : la passerelle n'en reçoit pas.
    func unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?) async throws -> KernelSessionGrant
    func unlockAbort(loginId: String, position: KernelAlertPosition?) async -> KernelServiceError
    /// `recover` : le dossier dont le code est oublié (#26902). L'ouverture du COFFRE, sous la session tenue, rend sa copie.
    func unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?, recover: String?) async throws -> KernelSessionGrant
    /// Dépose la copie qui manquait à un dossier que son propre code vient d'ouvrir ; `wrappedKey` nomme la clé qu'elle double.
    func keepRecoveryKey(folder: String, wrappedKey: String, recoveryKey: String, session: String) async throws
    /// L'essai et la fin d'un changement, copie comprise.
    func codeTrial(_ change: KernelCodeChange, startLoginRequest: String, session: String) async throws -> KernelCodeTrial?
    func codeFinish(_ change: KernelCodeChange, session: String, origin: String?, proof: KernelCodeProof?, codeKind: KernelCodeKind?) async throws -> KernelStatus
    /// Le consentement, coffre ouvert.
    func setAlertPosition(_ enabled: Bool, session: String) async throws
    func lock(session: String) async
    func codeStart(target: String, registrationRequest: String, session: String) async throws -> String
    /// `codeKind` : la forme du nouveau code du coffre (#22929) ; absente, la passerelle oublie l'ancienne. `nil` pour un dossier.
    func codeFinish(target: String, mode: KernelCategoryMode, registrationRecord: String?, wrappedKey: String, session: String, origin: String?,
                    proof: KernelCodeProof?, codeKind: KernelCodeKind?) async throws -> KernelStatus
    func createItem(clientItemId: String, category: KernelCategory, encryptedManifest: String, wrappedDek: String,
                    cipherSize: Int, partCount: Int, session: String) async throws -> KernelService.CreatedItem
    func uploadPart(itemId: String, index: Int, bytes: Data, session: String) async throws
    func commitItem(itemId: String, session: String) async throws
    func items(category: KernelCategory, cursor: String?, session: String) async throws -> KernelService.ItemPage
    func downloadPart(itemId: String, index: Int, session: String) async throws -> Data
    func deleteItem(itemId: String, session: String) async throws
    func attempts(session: String) async throws -> [KernelAttemptRow]
    func destroy(accountPassword: String) async throws
}

/// Une doublure qui ne connaît ni la position ni la copie d'un dossier s'en passe ; `KernelService` répond à toutes.
public extension KernelServiceProviding {
    func unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?) async throws -> KernelSessionGrant {
        try await unlockFinish(loginId: loginId, finishLoginRequest: finishLoginRequest, session: session)
    }

    func unlockAbort(loginId: String, position: KernelAlertPosition?) async -> KernelServiceError {
        await unlockAbort(loginId: loginId)
    }

    func setAlertPosition(_ enabled: Bool, session: String) async throws { throw KernelServiceError.unavailable }

    func unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?, recover: String?) async throws -> KernelSessionGrant {
        try await unlockFinish(loginId: loginId, finishLoginRequest: finishLoginRequest, session: session, position: position)
    }

    func keepRecoveryKey(folder: String, wrappedKey: String, recoveryKey: String, session: String) async throws { throw KernelServiceError.unavailable }

    func codeTrial(_ change: KernelCodeChange, startLoginRequest: String, session: String) async throws -> KernelCodeTrial? {
        try await codeTrial(target: change.target, mode: change.mode, registrationRecord: change.registrationRecord ?? "", wrappedKey: change.wrappedKey,
                            startLoginRequest: startLoginRequest, session: session)
    }

    func codeFinish(_ change: KernelCodeChange, session: String, origin: String?, proof: KernelCodeProof?, codeKind: KernelCodeKind?) async throws -> KernelStatus {
        try await codeFinish(target: change.target, mode: change.mode, registrationRecord: change.registrationRecord, wrappedKey: change.wrappedKey,
                             session: session, origin: origin, proof: proof, codeKind: codeKind)
    }
}

// MARK: - Service

/// Les appels `/me/kernel/*` et `/me/media-library`, sans décision produit.
/// Le jeton de session du Kernel voyage dans `X-Kernel-Session` ; il ne
/// remplace jamais la session du compte (Bearer).
public final class KernelService: KernelServiceProviding {
    public static let shared = KernelService()

    private let api: APIClient
    let network: URLSession
    let lanes: KernelPartLanes
    private let capabilities: GatewayCapabilityMemory
    private let openings: KernelOpenings
    /// Le compte de l'app : chacun a sa première ouverture (#22782).
    private let account: @Sendable @concurrent () async -> String?
    /// L'attente avant de refaire une demande ; les témoins la rendent immédiate.
    private let replayPause: @Sendable @concurrent (TimeInterval) async throws -> Void
    // Construits à l'usage : JSONEncoder / JSONDecoder ne sont pas Sendable.
    private var encoder: JSONEncoder { MeeshyCoders.encoder(.api) }
    private var decoder: JSONDecoder { MeeshyCoders.decoder(.api) }

    public convenience init(api: APIClient = .shared, capabilities: GatewayCapabilityMemory = .shared) {
        self.init(api: api, capabilities: capabilities, openings: .shared)
    }

    init(api: APIClient, capabilities: GatewayCapabilityMemory, openings: KernelOpenings,
         account: @escaping @Sendable @concurrent () async -> String? = { await AuthManager.shared.activeAccountId },
         replayPause: @escaping @Sendable @concurrent (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }) {
        self.api = api
        network = Self.uncached(api.urlSession)
        lanes = KernelPartLanes(api.urlSession)
        self.capabilities = capabilities
        self.openings = openings
        self.account = account
        self.replayPause = replayPause
    }

    /// La session de l'app, sans son cache : ni l'état du Kernel, ni un manifeste ou une part ne s'écrivent sur le disque à
    /// l'insu de l'app. Les parts scellées qu'elle garde, elle les range et les efface elle-même (`KernelSealedParts`, #26933). Même délégué, donc même épinglage de certificat.
    static func uncached(_ session: URLSession, wholeTransfer: TimeInterval? = nil) -> URLSession {
        let configuration = session.configuration
        configuration.urlCache = nil
        if let wholeTransfer { configuration.timeoutIntervalForResource = wholeTransfer }
        return URLSession(configuration: configuration, delegate: session.delegate, delegateQueue: nil)
    }

    private struct Envelope<T: Decodable>: Decodable {
        let success: Bool
        let data: T
    }

    private struct ErrorBody: Decodable {
        let error: String?
        let code: String?
        let lockedUntil: Date?
        let consecutiveFailures: Int?
        let destroyed: Bool?
        let attemptsBeforeNextConsequence: Int?
        let nextFailureDestroys: Bool?
        let reason: String?
        let retryAfter: Double?
        let retryAt: Date?
    }

    // MARK: Transport

    /// Une réponse, et l'avance de l'appareil sur l'horloge qui l'a servie.
    struct Answer {
        let data: Data
        let clockLead: TimeInterval
    }

    func send(_ endpoint: MeEndpoint, method: String, json: (any Encodable)? = nil, raw: Data? = nil, query: [URLQueryItem] = [],
              session: String? = nil, depositToken: String? = nil, mayBeAbsent: Bool = false) async throws -> Data {
        try await exchange(endpoint, method: method, json: json, raw: raw, query: query, session: session, depositToken: depositToken,
                           mayBeAbsent: mayBeAbsent).data
    }

    func exchange(
        _ endpoint: MeEndpoint,
        method: String,
        json: (any Encodable)? = nil,
        raw: Data? = nil,
        query: [URLQueryItem] = [],
        session: String? = nil,
        depositToken: String? = nil,
        mayBeAbsent: Bool = false,
        patience: TimeInterval? = nil,
        over line: URLSession? = nil,
        watchedBy watch: (any URLSessionTaskDelegate)? = nil
    ) async throws -> Answer {
        guard let token = api.currentTokens().auth, !token.isEmpty else { throw KernelServiceError.accountSessionExpired }
        let apiBaseURL = MeeshyConfig.shared.apiBaseURL
        guard var components = URLComponents(string: endpoint.absoluteURLString(apiBaseURL: apiBaseURL)) else {
            throw KernelServiceError.invalid(code: "URL")
        }
        if !query.isEmpty { components.queryItems = query }
        guard let url = components.url else { throw KernelServiceError.invalid(code: "URL") }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let patience { request.timeoutInterval = patience }
        for (key, value) in await ClientInfoProvider.shared.buildHeaders() {
            request.setValue(value, forHTTPHeaderField: key)
        }
        if let json {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try encoder.encode(AnyEncodable(json))
        } else if let raw {
            request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
            request.httpBody = raw
        }
        if let session { request.setValue(session, forHTTPHeaderField: "X-Kernel-Session") }
        if let depositToken { request.setValue(depositToken, forHTTPHeaderField: "X-Kernel-Deposit") }
        // Cette app sait lire un élément ajouté sans code : sans cet en-tête, la passerelle ne lui en sert aucun.
        request.setValue("1", forHTTPHeaderField: "X-Kernel-Deposits")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

        let (data, response) = try await answer(to: request, over: line ?? network, watchedBy: watch)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let clockLead = KernelServerClock.lead(over: (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Date"))
        // Avant l'observation : cette seule route manque, le Kernel n'est pas « absent » pour autant.
        if mayBeAbsent, GatewayRouteAbsence.isRouteAbsent(status: status, body: data) { throw KernelRouteNotYetServed() }
        if let capability = GatewayCapability.of(path: url.path) {
            capabilities.observe(capability, origin: GatewayCapabilityMemory.origin(ofAPIBaseURL: apiBaseURL), status: status, body: data)
        }
        if GatewayRouteAbsence.isRouteAbsent(status: status, body: data) { throw KernelServiceError.unavailable }
        guard (200...299).contains(status) else {
            throw mapError(status: status, body: data, from: endpoint, retryAfter: (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Retry-After"),
                           clockLead: clockLead)
        }
        return Answer(data: data, clockLead: clockLead)
    }

    /// Sans réponse, c'est souvent la connexion qui est morte sans le dire : gardée, elle rendrait muette la demande suivante aussi.
    private func answer(to request: URLRequest, over network: URLSession,
                        watchedBy watch: (any URLSessionTaskDelegate)? = nil) async throws -> (Data, URLResponse) {
        do {
            return try await network.data(for: request, delegate: watch)
        } catch let silence as URLError where silence.code == .timedOut {
            await network.flush()
            throw silence
        }
    }

    func mapError(status: Int, body: Data, from endpoint: MeEndpoint, retryAfter header: String? = nil,
                  clockLead: TimeInterval = 0) -> KernelServiceError {
        let err = try? decoder.decode(ErrorBody.self, from: body)
        let lockedUntil = err?.lockedUntil?.addingTimeInterval(clockLead)
        switch endpoint {
        case .kernelDestroy, .kernelDestroyConfirm:
            if let refusal = destroyRefusal(status: status, err, header) { return refusal }
        case .kernelUnlockStart, .kernelUnlockFinish, .kernelUnlockAbort:
            // Sans délai, c'est le Kernel fermé, pas une panne.
            if status == 503, let delay = Self.seconds(header.flatMap(Double.init)) { return .serverSilent(retryAfter: delay) }
        default: break
        }
        switch (status, err?.code) {
        case (401, _): return .accountSessionExpired
        case (503, _): return .unavailable
        case (_, "KERNEL_NO_VAULT"): return .noVault
        case (_, "KERNEL_VAULT_EXISTS"): return .alreadyExists
        case (_, "KERNEL_VAULT_DESTROYED"), (410, _): return .destroyed
        case (_, "KERNEL_LOCKED"), (423, _): return .locked(until: lockedUntil, failures: err?.consecutiveFailures ?? 0)
        case (_, "KERNEL_ATTEMPT_IN_PROGRESS"):
            return .attemptInProgress(until: err?.retryAt?.addingTimeInterval(clockLead), interrupted: err?.reason == "interrupted")
        case (_, "KERNEL_SESSION_REQUIRED"): return .sessionRequired
        case (_, "INVALID_PASSWORD"): return .invalidPassword
        case (403, "KERNEL_DEPOSIT_CODE_REQUIRED"): return .depositCodeRequired
        case (403, "KERNEL_DEPOSIT_TOKEN_INVALID"): return .depositTokenInvalid
        case (_, "KERNEL_QUOTA_EXCEEDED"): return .quotaExceeded
        case (429, "KERNEL_TOO_MANY_CODE_CHANGES"): return .tooManyCodeChanges
        case (409, "KERNEL_DEPOSIT_SETTING_CONFLICT"):
            guard let setting = try? decoder.decode(KernelDepositSettingReply.self, from: body) else { return .server(status: status) }
            return .depositSettingConflict(setting)
        case (_, "KERNEL_WRONG_CODE"):
            return .wrongCode(KernelUnlockFailure(
                consecutiveFailures: err?.consecutiveFailures ?? 0,
                lockedUntil: lockedUntil,
                destroyed: err?.destroyed ?? false,
                attemptsBeforeNextConsequence: err?.attemptsBeforeNextConsequence ?? 0,
                nextFailureDestroys: err?.nextFailureDestroys ?? false))
        case (400, "KERNEL_INVALID_INPUT") where err?.reason == "not-found": return .itemNotFound
        case (400, let code): return .invalid(code: code)
        default: return .server(status: status)
        }
    }

    /// Ces codes ne disent cela que sur l'effacement : ailleurs, un 429 est la limite commune et un 503 le Kernel fermé.
    private func destroyRefusal(status: Int, _ body: ErrorBody?, _ header: String?) -> KernelServiceError? {
        switch (status, body?.code) {
        case (400, "PASSWORD_REQUIRED"): return .invalidPassword
        case (409, "PASSWORD_NOT_SET"): return .passwordNotSet
        case (429, "RATE_LIMIT_EXCEEDED"):
            return .tooManyPasswordAttempts(retryAfter: Self.seconds(body?.retryAfter ?? header.flatMap(Double.init)))
        case (503, "KERNEL_DESTROY_UNAVAILABLE"): return .destroyUnavailable
        default: return nil
        }
    }

    private static func seconds(_ served: Double?) -> TimeInterval? { served.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil } }

    func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        try decoder.decode(Envelope<T>.self, from: data).data
    }

    // MARK: État, création

    /// L'écran du Kernel attend cette petite réponse : passé ce délai, on la redemande une fois sur une connexion neuve.
    private static let statusPatience: TimeInterval = 15

    public func status() async throws -> KernelStatus {
        func ask() async throws -> Answer { try await exchange(MeEndpoint.kernel, method: "GET", patience: Self.statusPatience) }
        let answer: Answer
        do {
            answer = try await ask()
        } catch let silence as URLError where silence.code == .timedOut {
            answer = try await ask()
        }
        return try decode(KernelStatus.self, answer.data).onDeviceClock(answer.clockLead)
    }

    public func setupStart(registrationRequest: String) async throws -> KernelSetupStarted {
        let data = try await send(MeEndpoint.kernelSetupStart, method: "POST", json: ["registrationRequest": registrationRequest])
        return try decode(KernelSetupStarted.self, data)
    }

    public struct WrappedCategory: Codable, Sendable, Equatable {
        public let category: KernelCategory
        public let wrappedKey: String
        public init(category: KernelCategory, wrappedKey: String) {
            self.category = category
            self.wrappedKey = wrappedKey
        }
    }

    /// Le corps de `POST /me/kernel/setup/finish` : `origin` est la clé que la
    /// passerelle lit pour la rendre dans `kernel:state` (écho reconnu).
    struct SetupFinishBody: Encodable {
        let registrationRecord: String
        let wrappedMasterKey: String
        let categories: [WrappedCategory]
        let origin: String?
        /// Absent quand la passerelle n'en a pas rendu : `null` serait refusé.
        let epoch: Int?
        var proof: KernelCodeProof?
        var codeKind: KernelCodeKind?
    }

    public func setupFinish(_ proposal: KernelSetupProposal, origin: String?, proof: KernelCodeProof?) async throws -> KernelSessionGrant {
        let body = SetupFinishBody(registrationRecord: proposal.registrationRecord, wrappedMasterKey: proposal.wrappedMasterKey,
                                   categories: proposal.categories, origin: origin, epoch: proposal.epoch, proof: proof,
                                   codeKind: proposal.codeKind)
        // Un coffre neuf n'a aucune session à refermer, mais la sienne compte : l'ouverture suivante ne la coupe pas.
        return try await openings.opening(for: await account()) { _ in
            let answer = try await exchange(MeEndpoint.kernelSetupFinish, method: "POST", json: body)
            return try decode(KernelSessionGrant.self, answer.data).onDeviceClock(answer.clockLead)
        }
    }

    // MARK: Ouverture

    public struct UnlockStarted: Decodable, Sendable {
        public let loginId: String
        public let loginResponse: String
        public let expiresAt: Date

        func onDeviceClock(_ lead: TimeInterval) -> UnlockStarted {
            UnlockStarted(loginId: loginId, loginResponse: loginResponse, expiresAt: expiresAt.addingTimeInterval(lead))
        }
    }

    public func unlockStart(target: String, startLoginRequest: String, session: String?) async throws -> UnlockStarted {
        let body = ["target": target, "startLoginRequest": startLoginRequest]
        let answer = try await replayed { try await exchange(MeEndpoint.kernelUnlockStart, method: "POST", json: body, session: session) }
        return try decode(UnlockStarted.self, answer.data).onDeviceClock(answer.clockLead)
    }

    public func unlockFinish(loginId: String, finishLoginRequest: String, session: String?) async throws -> KernelSessionGrant {
        try await unlockFinish(loginId: loginId, finishLoginRequest: finishLoginRequest, session: session, position: nil)
    }

    public func unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?) async throws -> KernelSessionGrant {
        try await unlockFinish(loginId: loginId, finishLoginRequest: finishLoginRequest, session: session, position: position, recover: nil)
    }

    public func unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?,
                             recover: String?) async throws -> KernelSessionGrant {
        let body = UnlockFinishBody(loginId: loginId, finishLoginRequest: finishLoginRequest, position: position, recover: recover)
        // Un dossier s'ouvre, ou se rouvre avec le code du Kernel, sous une session déjà tenue : seule l'ouverture du coffre en pose une.
        guard session == nil else { return try await finishUnlock(body, first: false, session: session) }
        return try await openings.opening(for: await account()) { try await finishUnlock(body, first: $0, session: nil) }
    }

    /// La copie de la clé d'un dossier que son propre code vient d'ouvrir (#26902).
    public func keepRecoveryKey(folder: String, wrappedKey: String, recoveryKey: String, session: String) async throws {
        _ = try await send(MeEndpoint.kernelFoldersRecovery, method: "POST", json: ["folder": folder, "wrappedKey": wrappedKey, "recoveryKey": recoveryKey],
                           session: session, mayBeAbsent: true)
    }

    private func finishUnlock(_ unlock: UnlockFinishBody, first: Bool, session: String?) async throws -> KernelSessionGrant {
        let body = unlock.telling(first: first)
        let answer = try await replayed { try await exchange(MeEndpoint.kernelUnlockFinish, method: "POST", json: body, session: session) }
        return try decode(KernelSessionGrant.self, answer.data).onDeviceClock(answer.clockLead)
    }

    /// Trois demandes en tout, et jamais une longue attente : au-delà, la personne attendrait pour rien.
    private static let replays = 2, longestReplayPause: TimeInterval = 5

    /// La base a manqué pendant l'ouverture : la passerelle dit quand refaire la MÊME demande, et garde l'essai déjà posé (#26665).
    /// Un essai qu'elle ne connaît plus ensuite ne dit rien du code.
    private func replayed(_ ask: () async throws -> Answer) async throws -> Answer {
        var replay = 0
        while true {
            do {
                return try await ask()
            } catch KernelServiceError.serverSilent(let delay?) where replay < Self.replays && delay <= Self.longestReplayPause {
                try await replayPause(delay)
                replay += 1
            } catch KernelServiceError.server(status: 409) where replay > 0 {
                throw KernelServiceError.serverSilent(retryAfter: nil)
            }
        }
    }

    struct UnlockFinishBody: Encodable {
        let loginId: String
        let finishLoginRequest: String
        /// Absent hors de la première ouverture : une passerelle d'avant #22782 l'ignore.
        var firstSinceLaunch: Bool?
        let position: KernelAlertPosition?
        /// Absent sauf pour un dossier au code oublié.
        var recover: String?

        func telling(first: Bool) -> UnlockFinishBody {
            var body = self
            body.firstSinceLaunch = first ? true : nil
            return body
        }
    }

    struct UnlockAbortBody: Encodable {
        let loginId: String
        let position: KernelAlertPosition?
    }

    /// Le code est faux (vu localement) : l'échec est compté tout de suite. Rend toujours une erreur typée.
    public func unlockAbort(loginId: String) async -> KernelServiceError { await unlockAbort(loginId: loginId, position: nil) }

    public func unlockAbort(loginId: String, position: KernelAlertPosition?) async -> KernelServiceError {
        do {
            let body = UnlockAbortBody(loginId: loginId, position: position)
            _ = try await replayed { try await exchange(MeEndpoint.kernelUnlockAbort, method: "POST", json: body) }
            return .server(status: 200)
        } catch let error as KernelServiceError {
            return error
        } catch {
            return .server(status: 0)
        }
    }

    public func lock(session: String) async {
        do {
            _ = try await send(MeEndpoint.kernelLock, method: "POST", json: [String: String](), session: session)
        } catch KernelServiceError.sessionRequired {
            // Déjà éteinte côté serveur.
        } catch {
            await openings.recordUnrevoked()
            Logger.network.error("Session Kernel non révoquée, elle s'éteindra en 15 min : \(String(describing: error), privacy: .public)")
        }
    }

    // MARK: Codes

    public func codeStart(target: String, registrationRequest: String, session: String) async throws -> String {
        struct Out: Decodable { let registrationResponse: String }
        let data = try await send(MeEndpoint.kernelCodeStart, method: "POST", json: ["target": target, "registrationRequest": registrationRequest], session: session)
        return try decode(Out.self, data).registrationResponse
    }

    /// Le corps de `POST /me/kernel/code/finish`, avec la même clé `origin`.
    struct CodeFinishBody: Encodable {
        let target: String
        let mode: String
        let registrationRecord: String?
        let wrappedKey: String
        /// Absente, la passerelle efface la copie précédente (#26902).
        var recoveryKey: String?
        let origin: String?
        var proof: KernelCodeProof?
        var codeKind: KernelCodeKind?
    }

    public func codeFinish(target: String, mode: KernelCategoryMode, registrationRecord: String?, wrappedKey: String, session: String, origin: String?,
                           proof: KernelCodeProof?, codeKind: KernelCodeKind?) async throws -> KernelStatus {
        try await codeFinish(KernelCodeChange(target: target, mode: mode, registrationRecord: registrationRecord, wrappedKey: wrappedKey), session: session,
                             origin: origin, proof: proof, codeKind: codeKind)
    }

    public func codeFinish(_ change: KernelCodeChange, session: String, origin: String?, proof: KernelCodeProof?, codeKind: KernelCodeKind?) async throws -> KernelStatus {
        let body = CodeFinishBody(target: change.target, mode: change.mode.rawValue, registrationRecord: change.registrationRecord, wrappedKey: change.wrappedKey,
                                  recoveryKey: change.recoveryKey, origin: origin, proof: proof, codeKind: codeKind)
        let answer = try await exchange(MeEndpoint.kernelCodeFinish, method: "POST", json: body, session: session)
        return try decode(KernelStatus.self, answer.data).onDeviceClock(answer.clockLead)
    }

    // MARK: Éléments

    /// L'élément que la passerelle tient pour ce `clientItemId` : le dépôt est
    /// IDEMPOTENT, un nouvel essai retrouve l'élément du premier — déjà validé
    /// quand seule la réponse s'était perdue.
    public struct CreatedItem: Sendable, Equatable {
        public let id: String
        public let isCommitted: Bool

        public init(id: String, isCommitted: Bool) {
            self.id = id
            self.isCommitted = isCommitted
        }
    }

    /// Gardé, rien à envoyer : ajouté avec le code, ou sans.
    static func isKept(_ state: String?) -> Bool { state == "COMMITTED" || state == "DEPOSITED" }

    public func createItem(clientItemId: String, category: KernelCategory, encryptedManifest: String, wrappedDek: String,
                           cipherSize: Int, partCount: Int, session: String) async throws -> CreatedItem {
        struct In: Encodable { let clientItemId: String; let category: KernelCategory; let encryptedManifest: String; let wrappedDek: String; let cipherSize: Int; let partCount: Int }
        struct Out: Decodable { let id: String; let state: String? }
        let data = try await send(MeEndpoint.kernelItems, method: "POST", json: In(clientItemId: clientItemId, category: category, encryptedManifest: encryptedManifest, wrappedDek: wrappedDek, cipherSize: cipherSize, partCount: partCount), session: session)
        let out = try decode(Out.self, data)
        return CreatedItem(id: out.id, isCommitted: Self.isKept(out.state))
    }

    public func uploadPart(itemId: String, index: Int, bytes: Data, session: String) async throws {
        _ = try await carryPart(MeEndpoint.kernelItemsByIdPartsByN(id: itemId, n: String(index)), method: "PUT", raw: bytes, session: session)
    }

    public func commitItem(itemId: String, session: String) async throws {
        _ = try await send(MeEndpoint.kernelItemsByIdCommit(id: itemId), method: "POST", json: [String: String](), session: session)
    }

    public struct ItemPage: Sendable {
        public let items: [KernelItemRow]
        public let nextCursor: String?

        public init(items: [KernelItemRow], nextCursor: String?) {
            self.items = items
            self.nextCursor = nextCursor
        }
    }

    public func items(category: KernelCategory, cursor: String?, session: String) async throws -> ItemPage {
        struct Page: Decodable {
            struct Pagination: Decodable { let nextCursor: String? }
            let data: [KernelItemRow]
            let pagination: Pagination?
        }
        var query = [URLQueryItem(name: "category", value: category.rawValue), URLQueryItem(name: "limit", value: "60")]
        if let cursor { query.append(URLQueryItem(name: "cursor", value: cursor)) }
        let data = try await send(MeEndpoint.kernelItems, method: "GET", query: query, session: session)
        let page = try decoder.decode(Page.self, from: data)
        return ItemPage(items: page.data, nextCursor: page.pagination?.nextCursor)
    }

    public func downloadPart(itemId: String, index: Int, session: String) async throws -> Data {
        try await carryPart(MeEndpoint.kernelItemsByIdPartsByN(id: itemId, n: String(index)), method: "GET", session: session)
    }

    public func deleteItem(itemId: String, session: String) async throws {
        _ = try await send(MeEndpoint.kernelItemsById(id: itemId), method: "DELETE", session: session)
    }

    /// Cette app nomme chaque événement (#24492) : elle demande donc tout le journal, effacements et ouvertures interrompues
    /// compris (#21623). Une passerelle plus ancienne ignore la demande.
    static let wholeJournal = [URLQueryItem(name: "all", value: "1")]

    public func attempts(session: String) async throws -> [KernelAttemptRow] {
        try decode([KernelAttemptRow].self, try await send(MeEndpoint.kernelAttempts, method: "GET", query: Self.wholeJournal, session: session))
    }

    public func setAlertPosition(_ enabled: Bool, session: String) async throws {
        _ = try await send(MeEndpoint.kernelAlertPosition, method: "PUT", json: ["enabled": enabled], session: session)
    }

    // MARK: Destruction

    public func destroy(accountPassword: String) async throws {
        _ = try await send(MeEndpoint.kernelDestroy, method: "POST", json: ["password": accountPassword])
    }

    /// Le lien reçu par e-mail ne suffit pas : la passerelle demande aussi le mot de passe du compte.
    public func confirmDestroy(emailToken: String, accountPassword: String) async throws {
        let (endpoint, body) = Self.destroyConfirmation(emailToken, accountPassword)
        _ = try await send(endpoint, method: "POST", json: body)
    }

    static func destroyConfirmation(_ emailToken: String, _ accountPassword: String) -> (endpoint: MeEndpoint, body: [String: String]) {
        (MeEndpoint.kernelDestroyConfirm, ["token": emailToken, "password": accountPassword])
    }

    // MARK: Source « Scènes »

    public enum SceneKind: String, Sendable, CaseIterable { case story, reel, post }

    public struct SceneMedia: Decodable, Sendable, Identifiable, Equatable {
        public struct Origin: Decodable, Sendable, Equatable {
            public let postId: String
            public let type: String
            public let createdAt: Date
            public let mediaIndex: Int
            public let mediaCount: Int
            /// La scène est la COPIE d'une story d'un autre, republiée sous moi :
            /// absent d'une passerelle plus ancienne, vrai seulement quand c'est une copie.
            public let copiesEphemeralSource: Bool?
            /// La première ligne du texte de la publication (écran P4) ; absente d'une passerelle plus ancienne.
            public let excerpt: String?

            /// Les fichiers ne sont pas mon œuvre : le Kernel ne les prend pas.
            public var copiesAnotherOnesWork: Bool { copiesEphemeralSource == true }
        }
        public let id: String
        public let mimeType: String
        public let fileUrl: String
        public let thumbnailUrl: String?
        public let thumbHash: String?
        public let width: Int?
        public let height: Int?
        public let duration: Int?
        public let fileSize: Int?
        public let originalName: String?
        public let origin: Origin
    }

    public func sceneMedia(kind: SceneKind, cursor: String?, query: String? = nil) async throws -> (items: [SceneMedia], nextCursor: String?) {
        struct Page: Decodable {
            struct Pagination: Decodable { let nextCursor: String? }
            let data: [SceneMedia]
            let pagination: Pagination?
        }
        var items = [URLQueryItem(name: "kind", value: kind.rawValue)]
        if let cursor { items.append(URLQueryItem(name: "cursor", value: cursor)) }
        if let query, !query.trimmingCharacters(in: .whitespaces).isEmpty { items.append(URLQueryItem(name: "q", value: query)) }
        let data = try await send(MeEndpoint.mediaLibrary, method: "GET", query: items)
        let page = try decoder.decode(Page.self, from: data)
        return (page.data, page.pagination?.nextCursor)
    }
}

/// Efface le type d'un `Encodable` pour l'encodeur commun.
private struct AnyEncodable: Encodable {
    let value: any Encodable
    init(_ value: any Encodable) { self.value = value }
    func encode(to encoder: Encoder) throws { try value.encode(to: encoder) }
}
