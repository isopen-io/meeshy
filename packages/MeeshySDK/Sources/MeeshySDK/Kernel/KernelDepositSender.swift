import Foundation

// MARK: - Le fil

/// Le corps de `POST /me/kernel/deposits`.
public struct KernelDepositRequest: Encodable, Equatable, Sendable {
    public let clientItemId: String
    public let folder: String
    public let epoch: Int
    public let keyId: String
    public let depositSeal: String
    public let encryptedManifest: String
    public let cipherSize: Int
    public let partCount: Int

    public init(clientItemId: String, seal: KernelDepositSeal, encryptedManifest: String, plainSize: Int) {
        self.clientItemId = clientItemId
        folder = seal.folder
        epoch = seal.epoch
        keyId = seal.keyId
        depositSeal = seal.value
        self.encryptedManifest = encryptedManifest
        cipherSize = KernelCrypto.cipherSize(plainSize: plainSize)
        partCount = KernelCrypto.partCount(plainSize: plainSize)
    }
}

/// Ce que la passerelle rend d'un ajout commencé. Sans jeton : l'élément est déjà gardé.
public struct KernelDepositTicket: Decodable, Equatable, Sendable {
    public let id: String
    public let state: String
    public let depositToken: String?

    public init(id: String, state: String, depositToken: String?) {
        self.id = id
        self.state = state
        self.depositToken = depositToken
    }

    public var isKept: Bool { KernelService.isKept(state) }
}

/// Les routes de l'ajout lui-même : le compte suffit, aucune session du Kernel.
public protocol KernelDepositSending: Sendable {
    func startDeposit(_ request: KernelDepositRequest) async throws -> KernelDepositTicket
    func uploadDepositPart(id: String, index: Int, bytes: Data, token: String) async throws
    func commitDeposit(id: String, token: String) async throws
    /// Seulement un ajout en cours : un élément gardé ne se retire qu'avec le code.
    func abandonDeposit(id: String, token: String) async throws
}

extension KernelService: KernelDepositSending {
    public func startDeposit(_ request: KernelDepositRequest) async throws -> KernelDepositTicket {
        try decode(KernelDepositTicket.self, try await send(MeEndpoint.kernelDeposits, method: "POST", json: request))
    }

    public func uploadDepositPart(id: String, index: Int, bytes: Data, token: String) async throws {
        _ = try await carryPart(MeEndpoint.kernelDepositsByIdPartsByN(id: id, n: String(index)), method: "PUT", raw: bytes, depositToken: token)
    }

    public func commitDeposit(id: String, token: String) async throws {
        _ = try await send(MeEndpoint.kernelDepositsByIdCommit(id: id), method: "POST", depositToken: token)
    }

    public func abandonDeposit(id: String, token: String) async throws {
        _ = try await send(MeEndpoint.kernelDepositsById(id: id), method: "DELETE", depositToken: token)
    }
}

// MARK: - Ce qui arrête un ajout

/// La suite à donner à un échec (conception § 7). Le reste, connu ou non, retombe sur le code : aucun refus n'est sans sortie.
public enum KernelDepositObstacle: Equatable, Sendable {
    /// Le code garde ce que l'ajout sans code ne sait pas finir.
    case needsCode
    /// Idem, et l'appareil s'en souvient.
    case codeRequired
    case vaultFull
    case accountSessionExpired
    /// Pas de réponse, ou l'envoi a été coupé : rien n'a été refusé, le même essai peut se refaire.
    case unanswered

    public init(_ error: any Error) {
        switch error {
        case KernelServiceError.depositCodeRequired: self = .codeRequired
        case KernelServiceError.quotaExceeded: self = .vaultFull
        case KernelServiceError.accountSessionExpired: self = .accountSessionExpired
        case is URLError, is CancellationError: self = .unanswered
        default: self = .needsCode
        }
    }

    /// Une validation partie, puis cette erreur : la passerelle a-t-elle pu garder l'élément ? Un refus qu'elle a écrit dit non.
    public static func leavesADoubt(_ error: any Error) -> Bool {
        switch error {
        case KernelServiceError.server(let status): status >= 500
        case KernelServiceError.unavailable: true
        case is KernelServiceError: false
        default: true
        }
    }
}

// MARK: - Un ajout

/// L'ajout d'UN élément, de la première ligne à la validation. Il ne tient ni session ni clé du coffre.
public struct KernelDepositSender: Sendable {
    public struct Job: Sendable {
        let request: KernelDepositRequest
        let sealPart: @Sendable (Int) throws -> Data

        public init(_ request: KernelDepositRequest, sealPart: @escaping @Sendable (Int) throws -> Data) {
            self.request = request
            self.sealPart = sealPart
        }
    }

    /// Ce que l'appelant dit et apprend en route.
    public struct Steps: Sendable {
        /// Lève quand plus rien ne doit partir, pas même un abandon : le compte a changé.
        let goOn: @Sendable @concurrent () async throws -> Void
        /// `false` : on y a renoncé en route.
        let isWanted: @Sendable () -> Bool
        let started: @Sendable (KernelDepositTicket) -> Void
        /// Une part scellée que la passerelle tient désormais : son élément, son rang, ses octets.
        let uploaded: @Sendable @concurrent (String, Int, Data) async -> Void
        /// Relu juste avant de valider. `false` : rien n'est gardé.
        let mayCommit: @Sendable @concurrent () async -> Bool

        public init(goOn: @escaping @Sendable @concurrent () async throws -> Void = {}, isWanted: @escaping @Sendable () -> Bool = { true },
                    started: @escaping @Sendable (KernelDepositTicket) -> Void = { _ in },
                    uploaded: @escaping @Sendable @concurrent (String, Int, Data) async -> Void = { _, _, _ in },
                    mayCommit: @escaping @Sendable @concurrent () async -> Bool = { true }) {
            self.goOn = goOn
            self.isWanted = isWanted
            self.started = started
            self.uploaded = uploaded
            self.mayCommit = mayCommit
        }
    }

    public enum Outcome: Equatable, Sendable {
        case kept(id: String)
        case withheld
    }

    private let service: any KernelDepositSending
    /// L'attente avant de renvoyer une part coupée ; les témoins la rendent immédiate.
    private let replayPause: @Sendable @concurrent (Int) async throws -> Void

    public init(service: any KernelDepositSending = KernelService.shared,
                replayPause: @escaping @Sendable @concurrent (Int) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }) {
        self.service = service
        self.replayPause = replayPause
    }

    /// Rejouer le même élément ne le double pas : la passerelle le reconnaît à son sceau. Un jeton perdu se redemande UNE fois.
    @concurrent public func send(_ job: Job, _ steps: Steps = Steps()) async throws -> Outcome {
        var mayRenew = true
        while true {
            let ticket = try await start(job, steps)
            if ticket.isKept { return .kept(id: ticket.id) }
            guard let token = ticket.depositToken else { throw KernelServiceError.invalid(code: nil) }
            do {
                return try await finish(job, steps, id: ticket.id, token: token)
            } catch KernelServiceError.depositTokenInvalid where mayRenew {
                mayRenew = false
            }
        }
    }

    private func check(_ steps: Steps) async throws {
        try await steps.goOn()
        try Task.checkCancellation()
        if !steps.isWanted() { throw CancellationError() }
    }

    /// Hors d'atteinte de l'annulation : une ligne créée sans réponse lue ne pourrait plus être abandonnée.
    private func start(_ job: Job, _ steps: Steps) async throws -> KernelDepositTicket {
        try await check(steps)
        let ticket = try await Task { [service] in try await service.startDeposit(job.request) }.value
        steps.started(ticket)
        return ticket
    }

    private func finish(_ job: Job, _ steps: Steps, id: String, token: String) async throws -> Outcome {
        do {
            try await sendParts(of: job, steps, id: id, token: token)
            try await check(steps)
        } catch {
            if Task.isCancelled || !steps.isWanted() { await abandon(id, token: token, steps) }
            throw error
        }
        guard await steps.mayCommit() else {
            await abandon(id, token: token, steps)
            return .withheld
        }
        try await Task { [service] in try await service.commitDeposit(id: id, token: token) }.value
        return .kept(id: id)
    }

    /// Les parts envoyées en même temps.
    static let width = 3
    /// Les envois d'une même part, coupures comprises.
    static let tries = 3

    /// Un échec arrête les autres, et n'est rendu qu'une fois toutes retombées : rien ne part encore quand l'ajout s'abandonne.
    private func sendParts(of job: Job, _ steps: Steps, id: String, token: String) async throws {
        try await withThrowingTaskGroup(of: Void.self) { group in
            let count = job.request.partCount
            for part in 0..<count {
                if part >= Self.width { try await group.next() }
                group.addTask {
                    try await check(steps)
                    let sealed = try job.sealPart(part)
                    try await upload(sealed, as: part, of: id, token: token, steps)
                    await steps.uploaded(id, part, sealed)
                }
            }
            try await group.waitForAll()
        }
    }

    /// Une coupure ne perd que la part en route : la même repart, celles déjà reçues restent. Un refus de la passerelle, lui, remonte.
    private func upload(_ sealed: Data, as part: Int, of id: String, token: String, _ steps: Steps) async throws {
        for attempt in 1..<Self.tries {
            do {
                return try await service.uploadDepositPart(id: id, index: part, bytes: sealed, token: token)
            } catch let cut as URLError where cut.code != .cancelled {
                try await replayPause(attempt)
                try await check(steps)
            }
        }
        try await service.uploadDepositPart(id: id, index: part, bytes: sealed, token: token)
    }

    /// Un ajout abandonné s'efface de la passerelle ; sinon elle le balaie, son jeton expiré.
    private func abandon(_ id: String, token: String, _ steps: Steps) async {
        guard (try? await steps.goOn()) != nil else { return }
        _ = try? await Task { [service] in try await service.abandonDeposit(id: id, token: token) }.value
    }
}
