import CryptoKit
import Foundation

// MARK: - Ouvrir une fois avant de poser un code (#26067)

/// L'ouverture d'essai d'un code proposé. `wrappedKey` est la clé enveloppée telle que la passerelle l'a REÇUE :
/// c'est elle qu'il faut ouvrir, jamais la copie restée sur l'appareil.
public struct KernelCodeTrial: Decodable, Sendable, Equatable {
    public let wrappedKey: String
    public let loginResponse: String
    public let trialToken: String
    /// À la création : les clés de dossier telles que la passerelle les a reçues (#26438).
    public let categories: [KernelService.WrappedCategory]?

    public init(wrappedKey: String, loginResponse: String, trialToken: String, categories: [KernelService.WrappedCategory]? = nil) {
        self.wrappedKey = wrappedKey
        self.loginResponse = loginResponse
        self.trialToken = trialToken
        self.categories = categories
    }
}

/// Ce que l'appareil joint à la fin : le code proposé a ouvert une fois.
public struct KernelCodeProof: Encodable, Sendable, Equatable {
    public let trialToken: String
    public let finishLoginRequest: String

    public init(trialToken: String, finishLoginRequest: String) {
        self.trialToken = trialToken
        self.finishLoginRequest = finishLoginRequest
    }
}

/// Le code proposé n'a pas ouvert : rien n'est posé, l'ancien code reste.
public struct KernelCodeNotProven: Error, Equatable {
    public init() {}
}

/// Ce qu'un code protège : la clé maîtresse du coffre, ou celle d'un dossier à code propre.
public enum KernelCodeDoor: Sendable {
    case vault(masterKey: SymmetricKey)
    case category(KernelCategory, key: SymmetricKey, masterKey: SymmetricKey)
    /// Un genre gardé à part (#26896).
    case separate(KernelSeparateFolder, key: SymmetricKey, masterKey: SymmetricKey)

    public var target: String {
        switch self {
        case .vault: return "VAULT"
        case .category(let category, _, _): return category.rawValue
        case .separate(let folder, _, _): return folder.rawValue
        }
    }

    public var mode: KernelCategoryMode {
        switch self {
        case .vault: return .inherited
        case .category, .separate: return .ownCode
        }
    }

    public func wrap(exportKey: Data) throws -> String {
        switch self {
        case .vault(let masterKey):
            return try KernelCrypto.wrapMasterKey(masterKey, kek: wrapping(exportKey))
        case .category(_, let key, _), .separate(_, let key, _):
            return try KernelCrypto.wrapCategoryKey(key, with: wrapping(exportKey), category: target)
        }
    }

    /// La clé enveloppée rend-elle bien celle que ce code protège ?
    public func isOpened(by exportKey: Data, _ wrapped: String) -> Bool {
        switch self {
        case .vault(let masterKey):
            return (try? KernelCrypto.unwrapMasterKey(wrapped, kek: wrapping(exportKey))) == masterKey
        case .category(_, let key, _), .separate(_, let key, _):
            return (try? KernelCrypto.unwrapCategoryKey(wrapped, with: wrapping(exportKey), category: target)) == key
        }
    }

    private func wrapping(_ exportKey: Data) -> SymmetricKey {
        switch self {
        case .vault:
            return KernelCrypto.kek(exportKey: exportKey, target: target)
        case .category(_, _, let masterKey), .separate(_, _, let masterKey):
            return KernelCrypto.ownCategoryWrappingKey(masterKey: masterKey, categoryExportKey: exportKey, category: target)
        }
    }
}

public extension KernelCodeTrial {
    /// Rejoue l'ouverture avec le code proposé, sur la clé que la passerelle a reçue.
    func prove(_ door: KernelCodeDoor, code: String, state: String, with opaque: any KernelOpaqueClient) async throws -> KernelCodeProof {
        guard let done = try await opaque.finishLogin(code: code, state: state, response: loginResponse),
              let exportKey = Data(base64URLKernel: done.exportKey), door.isOpened(by: exportKey, wrappedKey)
        else { throw KernelCodeNotProven() }
        return KernelCodeProof(trialToken: trialToken, finishLoginRequest: done.finishRequest)
    }

    /// Une création ne finit que si CHAQUE clé de dossier reçue s'ouvre avec la clé maîtresse (#26438).
    func proveFolders(_ keys: [KernelCategory: SymmetricKey], masterKey: SymmetricKey) throws {
        let received = Dictionary((categories ?? []).map { ($0.category, $0.wrappedKey) }, uniquingKeysWith: { first, _ in first })
        for (category, key) in keys {
            guard let wrapped = received[category], Self.opens(wrapped, folder: category.rawValue, with: masterKey, giving: key) else { throw KernelCodeNotProven() }
        }
    }

    /// Un dossier rend son code propre : sa clé reçue doit s'ouvrir avec la clé maîtresse seule (#26438).
    func proveReturned(_ category: KernelCategory, key: SymmetricKey, masterKey: SymmetricKey) throws -> KernelCodeProof {
        try proveReturned(folder: category.rawValue, key: key, masterKey: masterKey)
    }

    /// De même sous son nom de fil : un dossier de médias, ou un genre à part.
    func proveReturned(folder: String, key: SymmetricKey, masterKey: SymmetricKey) throws -> KernelCodeProof {
        guard Self.opens(wrappedKey, folder: folder, with: masterKey, giving: key) else { throw KernelCodeNotProven() }
        return KernelCodeProof(trialToken: trialToken, finishLoginRequest: "")
    }

    private static func opens(_ wrapped: String, folder: String, with masterKey: SymmetricKey, giving key: SymmetricKey) -> Bool {
        (try? KernelCrypto.unwrapCategoryKey(wrapped, with: masterKey, category: folder)) == key
    }
}

/// Ce qu'une création propose : identique à l'essai et à la fin, sinon la passerelle refuse.
public struct KernelSetupProposal: Sendable {
    public let registrationRecord: String
    public let wrappedMasterKey: String
    public let categories: [KernelService.WrappedCategory]
    public let epoch: Int?
    public let codeKind: KernelCodeKind?

    public init(registrationRecord: String, wrappedMasterKey: String, categories: [KernelService.WrappedCategory], epoch: Int?,
                codeKind: KernelCodeKind? = nil) {
        self.registrationRecord = registrationRecord
        self.wrappedMasterKey = wrappedMasterKey
        self.categories = categories
        self.epoch = epoch
        self.codeKind = codeKind
    }
}

extension KernelService {
    struct SetupTrialBody: Encodable {
        let registrationRecord: String
        let wrappedMasterKey: String
        let categories: [WrappedCategory]
        let epoch: Int?
        let startLoginRequest: String
    }

    struct CodeTrialBody: Encodable {
        let target: String
        let mode: String
        let registrationRecord: String
        let wrappedKey: String
        var recoveryKey: String?
        let startLoginRequest: String
    }

    public func setupTrial(_ proposal: KernelSetupProposal, startLoginRequest: String) async throws -> KernelCodeTrial? {
        let body = SetupTrialBody(registrationRecord: proposal.registrationRecord, wrappedMasterKey: proposal.wrappedMasterKey,
                                  categories: proposal.categories, epoch: proposal.epoch, startLoginRequest: startLoginRequest)
        return try await trial(MeEndpoint.kernelSetupTrial, body, session: nil)
    }

    public func codeTrial(target: String, mode: KernelCategoryMode, registrationRecord: String, wrappedKey: String,
                          startLoginRequest: String, session: String) async throws -> KernelCodeTrial? {
        try await codeTrial(KernelCodeChange(target: target, mode: mode, registrationRecord: registrationRecord, wrappedKey: wrappedKey),
                            startLoginRequest: startLoginRequest, session: session)
    }

    public func codeTrial(_ change: KernelCodeChange, startLoginRequest: String, session: String) async throws -> KernelCodeTrial? {
        let body = CodeTrialBody(target: change.target, mode: change.mode.rawValue, registrationRecord: change.registrationRecord ?? "", wrappedKey: change.wrappedKey,
                                 recoveryKey: change.recoveryKey, startLoginRequest: startLoginRequest)
        return try await trial(MeEndpoint.kernelCodeTrial, body, session: session)
    }

    /// `nil` : une passerelle d'avant #26067 ne connaît pas la route, le code se pose alors comme avant. Tout autre refus
    /// remonte, une panne passagère comprise : la confondre avec l'absence sauterait l'essai.
    private func trial(_ endpoint: MeEndpoint, _ body: some Encodable, session: String?) async throws -> KernelCodeTrial? {
        do {
            return try decode(KernelCodeTrial.self, try await send(endpoint, method: "POST", json: body, session: session, mayBeAbsent: true))
        } catch is KernelRouteNotYetServed {
            return nil
        }
    }
}

/// Une route plus récente que cette passerelle : elle ne dit rien du Kernel lui-même, qui reste servi.
struct KernelRouteNotYetServed: Error {}
