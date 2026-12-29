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

// MARK: - Modèles du fil

public enum KernelCategory: String, Codable, Sendable, CaseIterable, Identifiable {
    case image = "IMAGE"
    case video = "VIDEO"
    case document = "DOCUMENT"
    case audio = "AUDIO"

    public var id: String { rawValue }

    /// La catégorie déduite d'un type MIME (modifiable par l'utilisateur, N11).
    public static func inferred(fromMimeType mime: String) -> KernelCategory {
        if mime.hasPrefix("image/") { return .image }
        if mime.hasPrefix("video/") { return .video }
        if mime.hasPrefix("audio/") { return .audio }
        return .document
    }
}

public enum KernelCategoryMode: String, Codable, Sendable {
    case inherited = "INHERITED"
    case ownCode = "OWN_CODE"
}

/// La forme du code du coffre (#22929), déclarée par l'appareil qui le pose : le pavé s'ouvre dedans.
public enum KernelCodeKind: String, Codable, Sendable, Equatable {
    case alphanumeric
    case digits
}

public struct KernelStatus: Decodable, Sendable, Equatable {
    public enum State: String, Decodable, Sendable { case noVault = "NONE", active = "ACTIVE", destroyed = "DESTROYED" }

    public struct Category: Decodable, Sendable, Equatable {
        public let category: KernelCategory
        public let mode: KernelCategoryMode
        public let itemCount: Int
    }

    public let state: State
    public let vaultId: String?
    public let epoch: Int?
    public let ready: Bool?
    public private(set) var consecutiveFailures: Int?
    /// En heure de l'appareil (`KernelServerClock`).
    public private(set) var lockedUntil: Date?
    /// La fin d'une pause due à des ouvertures interrompues (#26124), en heure de l'appareil. Elle ne dit rien d'un code faux.
    public private(set) var unlockRetryAt: Date?
    public let attemptInProgress: Bool?
    public private(set) var attemptsBeforeNextConsequence: Int?
    public private(set) var nextConsequence: String?
    public private(set) var nextPauseMs: Double?
    public private(set) var nextFailureDestroys: Bool?
    public let destroyAt: Int?
    public let categories: [Category]?
    public let destroyedAt: Date?
    public let reason: String?
    /// Ce que la passerelle sait garder hors des quatre catégories, dans tous les états. Absent : une passerelle plus ancienne.
    public let supportedFolders: [String]?
    /// L'état de ces dossiers, Kernel actif seulement.
    public let folders: [Folder]?
    /// L'ajout sans code (#25158). Absent : une passerelle plus ancienne.
    public let deposit: KernelDepositStatus?
    /// Les courriels d'alerte portent la position de l'appareil (#22777). Absent : une passerelle plus ancienne.
    public let alertPosition: Bool?
    /// Un texte brut, comme `folder` : une forme inconnue ne rend pas l'état illisible.
    let codeKind: String?

    /// La forme du code du COFFRE ; `nil` si personne ne l'a dite, ou si elle est inconnue de cette version.
    public var vaultCodeKind: KernelCodeKind? { codeKind.flatMap(KernelCodeKind.init(rawValue:)) }

    /// `folder` reste un texte brut : un dossier d'une version plus récente ne rend pas l'état illisible.
    public struct Folder: Decodable, Sendable, Equatable {
        public let folder: String
        public let ready: Bool
        public let itemCount: Int
    }

    /// Cette passerelle sait garder un message, que le Kernel existe ou non. `false` : l'entrée « Ajouter au Kernel » est ABSENTE.
    public var keepsMessages: Bool { supportedFolders?.contains(KernelKept.folder) ?? false }

    /// L'état du dossier des messages gardés ; `nil` sans Kernel actif.
    public var keptFolder: Folder? { folders?.first { $0.folder == KernelKept.folder } }

    func onDeviceClock(_ lead: TimeInterval) -> KernelStatus {
        var shifted = self
        shifted.lockedUntil = lockedUntil?.addingTimeInterval(lead)
        shifted.unlockRetryAt = unlockRetryAt?.addingTimeInterval(lead)
        return shifted
    }

    /// Le même état une fois un code juste accepté : la passerelle vient de remettre les essais à zéro et de lever les pauses.
    public func afterRightCode() -> KernelStatus {
        let limit = destroyAt ?? KernelAttemptPolicy.destroyAt
        let next = KernelAttemptPolicy.attemptsBeforeNextConsequence(failures: 0, destroyAt: limit)
        var opened = self
        opened.consecutiveFailures = 0
        opened.lockedUntil = nil
        opened.unlockRetryAt = nil
        opened.attemptsBeforeNextConsequence = next.attempts
        opened.nextConsequence = next.consequence.rawValue
        opened.nextPauseMs = next.lockFor * 1_000
        opened.nextFailureDestroys = KernelAttemptPolicy.nextFailureDestroys(failures: 0, destroyAt: limit)
        return opened
    }
}

public struct KernelSessionGrant: Decodable, Sendable {
    public struct CategoryKey: Decodable, Sendable {
        public let category: KernelCategory
        public let mode: KernelCategoryMode
        public let wrappedKey: String?
    }

    public let sessionToken: String
    /// En heure de l'appareil (`KernelServerClock`).
    public private(set) var expiresAt: Date
    public let epoch: Int
    public let target: String?
    public let wrappedMasterKey: String?
    public let categories: [CategoryKey]?
    public let folders: [FolderKey]?
    /// Le coffre, le réglage et les paires de l'ajout sans code (#25158).
    public let deposit: KernelDepositGrant?

    public struct FolderKey: Decodable, Sendable {
        public let folder: String
        public let wrappedKey: String?
    }

    func onDeviceClock(_ lead: TimeInterval) -> KernelSessionGrant {
        var shifted = self
        shifted.expiresAt = expiresAt.addingTimeInterval(lead)
        return shifted
    }
}

public struct KernelUnlockFailure: Decodable, Sendable, Equatable {
    public let consecutiveFailures: Int
    public let lockedUntil: Date?
    public let destroyed: Bool
    public let attemptsBeforeNextConsequence: Int
    public let nextFailureDestroys: Bool
}

public struct KernelItemRow: KernelFolderRow, Decodable, Sendable, Identifiable, Equatable {
    public let id: String
    /// L'identifiant tiré par l'appareil : la DEK est scellée sous lui.
    public let clientItemId: String
    public let category: KernelCategory
    public let cipherSize: Int
    public let partCount: Int
    public private(set) var encryptedManifest: String
    public let wrappedDek: String?
    public let createdAt: Date
    public let origin: String?
    public let depositSeal: String?
    public let depositKeyId: String?
    /// Un appareil n'a pas su l'ouvrir, et l'a dit à la passerelle.
    public let unreadable: Bool?

    /// Un élément que cet appareil vient de ranger avec le code (#24641) : montré sans attendre que la passerelle le relise.
    public init(id: String, clientItemId: String, category: KernelCategory, cipherSize: Int, partCount: Int,
                encryptedManifest: String, wrappedDek: String, createdAt: Date) {
        self.id = id
        self.clientItemId = clientItemId
        self.category = category
        self.cipherSize = cipherSize
        self.partCount = partCount
        self.encryptedManifest = encryptedManifest
        self.wrappedDek = wrappedDek
        self.createdAt = createdAt
        origin = nil
        depositSeal = nil
        depositKeyId = nil
        unreadable = nil
    }

    /// Ce qui suffit à relire le contenu : un dossier entier tient ainsi en mémoire, vignettes en moins.
    public var withoutManifest: KernelItemRow {
        var row = self
        row.encryptedManifest = ""
        return row
    }
}

public struct KernelAttemptRow: Decodable, Sendable, Identifiable, Equatable {
    public var id: String { "\(kind ?? "")-\(at.timeIntervalSince1970)" }
    /// Le type de l'événement, tel que la passerelle le nomme. Absent : une passerelle plus ancienne.
    public let kind: String?
    public let success: Bool
    public let at: Date
    public let device: String?
    public let location: String?
    public let ip: String?
}

/// Les refus du Kernel, lus dans le corps de l'erreur (le pipeline commun les aplatirait).
public enum KernelServiceError: Error, Equatable, Sendable {
    case unavailable
    case noVault
    case alreadyExists
    case destroyed
    case locked(until: Date?, failures: Int)
    /// Une ouverture attend son tour : `until` dit jusqu'à quand. `interrupted` : une pause après plusieurs ouvertures
    /// interrompues ; sinon, une seule reste sans suite.
    case attemptInProgress(until: Date?, interrupted: Bool)
    case wrongCode(KernelUnlockFailure)
    /// La base du serveur manque pendant la vérification d'un code (#26665) : rien ne dit si le code est juste.
    /// `retryAfter` : en secondes, quand refaire la même demande ; `nil` : l'essai est parti avec la panne, il faut en ouvrir un autre.
    case serverSilent(retryAfter: TimeInterval?)
    case sessionRequired
    case invalidPassword
    /// Ce compte n'a pas de mot de passe : l'effacement ne peut pas le vérifier.
    case passwordNotSet
    /// Trop de mots de passe essayés pour effacer. `retryAfter` : en secondes, si la passerelle le dit.
    case tooManyPasswordAttempts(retryAfter: TimeInterval?)
    /// Trop de changements de code en une heure, essais compris. Rien n'a changé.
    case tooManyCodeChanges
    /// L'effacement ne peut pas se vérifier pour l'instant. Rien n'est effacé, et le Kernel, lui, répond.
    case destroyUnavailable
    case invalid(code: String?)
    /// L'élément n'existe pas, ou plus, dans ce coffre.
    case itemNotFound
    /// « Demander le code à chaque ajout » est activé.
    case depositCodeRequired
    /// Un autre appareil a changé ce réglage entre-temps : voici où il en est.
    case depositSettingConflict(KernelDepositSettingReply)
    /// Le jeton d'un ajout sans code a expiré, ou un autre l'a remplacé.
    case depositTokenInvalid
    /// Le coffre est plein : le code n'y changerait rien.
    case quotaExceeded
    case server(status: Int)
    case accountSessionExpired
}

/// Le début d'une création. `epoch` se renvoie telle quelle à la fin ; `nil` : cette passerelle ne la dit pas encore.
public struct KernelSetupStarted: Decodable, Sendable, Equatable {
    public let registrationResponse: String
    public let epoch: Int?

    public init(registrationResponse: String, epoch: Int? = nil) {
        self.registrationResponse = registrationResponse
        self.epoch = epoch
    }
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

/// Une doublure qui ne connaît pas la position s'en passe ; `KernelService` répond aux trois.
public extension KernelServiceProviding {
    func unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?) async throws -> KernelSessionGrant {
        try await unlockFinish(loginId: loginId, finishLoginRequest: finishLoginRequest, session: session)
    }

    func unlockAbort(loginId: String, position: KernelAlertPosition?) async -> KernelServiceError {
        await unlockAbort(loginId: loginId)
    }

    func setAlertPosition(_ enabled: Bool, session: String) async throws { throw KernelServiceError.unavailable }
}

// MARK: - Service

/// Les appels `/me/kernel/*` et `/me/media-library`, sans décision produit.
/// Le jeton de session du Kernel voyage dans `X-Kernel-Session` ; il ne
/// remplace jamais la session du compte (Bearer).
public final class KernelService: KernelServiceProviding {
    public static let shared = KernelService()

    private let api: APIClient
    let network: URLSession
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
        self.capabilities = capabilities
        self.openings = openings
        self.account = account
        self.replayPause = replayPause
    }

    /// La session de l'app, sans son cache : ni l'état du Kernel, ni un manifeste ou une part, même scellés, ne s'écrivent sur
    /// le disque. Même délégué, donc même épinglage de certificat.
    static func uncached(_ session: URLSession) -> URLSession {
        let configuration = session.configuration
        configuration.urlCache = nil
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
        mayBeAbsent: Bool = false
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

        let (data, response) = try await network.data(for: request)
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

    public func status() async throws -> KernelStatus {
        let answer = try await exchange(MeEndpoint.kernel, method: "GET")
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
        // Ouvrir un dossier se fait sous une session déjà tenue : seule l'ouverture du coffre en pose une.
        guard session == nil else { return try await finishUnlock(loginId, finishLoginRequest, first: false, session: session, position) }
        return try await openings.opening(for: await account()) { try await finishUnlock(loginId, finishLoginRequest, first: $0, session: nil, position) }
    }

    private func finishUnlock(_ loginId: String, _ finishLoginRequest: String, first: Bool, session: String?,
                              _ position: KernelAlertPosition?) async throws -> KernelSessionGrant {
        let body = UnlockFinishBody(loginId: loginId, finishLoginRequest: finishLoginRequest, firstSinceLaunch: first ? true : nil, position: position)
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
        let firstSinceLaunch: Bool?
        let position: KernelAlertPosition?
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
        let origin: String?
        var proof: KernelCodeProof?
        var codeKind: KernelCodeKind?
    }

    public func codeFinish(target: String, mode: KernelCategoryMode, registrationRecord: String?, wrappedKey: String, session: String, origin: String?,
                           proof: KernelCodeProof?, codeKind: KernelCodeKind?) async throws -> KernelStatus {
        let body = CodeFinishBody(target: target, mode: mode.rawValue, registrationRecord: registrationRecord, wrappedKey: wrappedKey, origin: origin, proof: proof,
                                  codeKind: codeKind)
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
        _ = try await send(MeEndpoint.kernelItemsByIdPartsByN(id: itemId, n: String(index)), method: "PUT", raw: bytes, session: session)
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
        try await send(MeEndpoint.kernelItemsByIdPartsByN(id: itemId, n: String(index)), method: "GET", session: session)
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
