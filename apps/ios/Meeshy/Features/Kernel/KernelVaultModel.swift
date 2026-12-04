import CryptoKit
import Foundation
import MeeshySDK
import SwiftUI

/// L'état du Kernel vu par l'app : ce que l'écran rend à chaque instant.
enum KernelPhase: Equatable {
    case loading
    case unavailable
    case intro
    case locked(KernelLockInfo)
    case pausedUntil(Date, failures: Int)
    case destroyed(at: Date?, byFailures: Bool)
    case open
    case failed(String)
}

struct KernelLockInfo: Equatable {
    var failures: Int
    var attemptsBeforeNextConsequence: Int
    var nextConsequenceIsDestroy: Bool
    var nextPause: TimeInterval
    var nextFailureDestroys: Bool
}

/// Une catégorie à code propre pas encore ouverte dans cette session : on
/// demande son code (N9), on ne verrouille pas tout le coffre.
struct KernelCategoryClosed: Error, Equatable {
    let category: KernelCategory
}

/// Un élément déchiffré pour l'affichage : son manifeste, jamais son contenu.
struct KernelEntry: Identifiable, Equatable {
    let id: String
    let row: KernelItemRow
    let manifest: KernelManifest
}

/// Orchestration du coffre (conception § 3.2) : OPAQUE + CryptoKit + routes.
///
/// Les clés (MK, clés de catégorie) vivent EN MÉMOIRE seulement, et
/// s'effacent au verrouillage manuel, au verrouillage automatique, au passage
/// en arrière-plan et à tout `kernel:state` venu d'un autre appareil.
@MainActor
final class KernelVaultModel: ObservableObject {
    // #9694 : la deinit synthétisée serait isolée au MainActor (isolation par
    // défaut) et double-libérerait au démontage hors d'une tâche.
    nonisolated deinit {}

    @Published private(set) var phase: KernelPhase = .loading
    @Published private(set) var status: KernelStatus?
    @Published private(set) var entries: [KernelCategory: [KernelEntry]] = [:]
    @Published private(set) var openedCategories: Set<KernelCategory> = []
    @Published var isWorking = false
    @Published var lastError: String?
    /// Délai du verrouillage automatique (N12) : 0 = immédiat en arrière-plan.
    @AppStorage("kernel.autoLockSeconds") var autoLockSeconds: Int = 60

    private let service: KernelService
    private let opaque: (any KernelOpaqueClient)?
    private var masterKey: SymmetricKey?
    private var categoryKeys: [KernelCategory: SymmetricKey] = [:]
    private var sessionToken: String?
    private var sessionExpiresAt: Date?
    private var backgroundedAt: Date?

    init(service: KernelService = .shared, opaque: (any KernelOpaqueClient)? = KernelOpaqueProvider.current) {
        self.service = service
        self.opaque = opaque
    }

    /// Une deinit isolée au MainActor tue xctest au démontage (Swift #85663).
    nonisolated deinit {}

    var isAvailable: Bool { opaque != nil }
    var isOpen: Bool { phase == .open }

    func mode(of category: KernelCategory) -> KernelCategoryMode {
        status?.categories?.first { $0.category == category }?.mode ?? .inherited
    }

    func count(of category: KernelCategory) -> Int {
        status?.categories?.first { $0.category == category }?.itemCount ?? 0
    }

    func isReadable(_ category: KernelCategory) -> Bool { categoryKeys[category] != nil }

    // MARK: - État

    func refresh() async {
        guard opaque != nil else { phase = .unavailable; return }
        do {
            let status = try await service.status()
            self.status = status
            phase = Self.phase(for: status, isOpen: masterKey != nil && sessionToken != nil)
        } catch KernelServiceError.unavailable {
            phase = .unavailable
        } catch {
            if case .loading = phase { phase = .failed(Self.message(for: error)) }
        }
    }

    static func phase(for status: KernelStatus, isOpen: Bool) -> KernelPhase {
        switch status.state {
        case .noVault:
            return .intro
        case .destroyed:
            return .destroyed(at: status.destroyedAt, byFailures: status.reason == "FAILURES")
        case .active:
            if status.ready != true { return .intro }
            if let until = status.lockedUntil, until > Date() {
                return .pausedUntil(until, failures: status.consecutiveFailures ?? 0)
            }
            if isOpen { return .open }
            return .locked(KernelLockInfo(
                failures: status.consecutiveFailures ?? 0,
                attemptsBeforeNextConsequence: status.attemptsBeforeNextConsequence ?? 0,
                nextConsequenceIsDestroy: status.nextConsequence == "destroy",
                nextPause: (status.nextPauseMs ?? 0) / 1000,
                nextFailureDestroys: status.nextFailureDestroys ?? false))
        }
    }

    // MARK: - Création (N1)

    func create(code: String) async -> Bool {
        guard let opaque else { return false }
        isWorking = true
        defer { isWorking = false }
        do {
            let reg = try await opaque.startRegistration(code: code)
            let response = try await service.setupStart(registrationRequest: reg.request)
            let fin = try await opaque.finishRegistration(code: code, state: reg.state, response: response)
            guard let exportKey = Data(base64URLKernel: fin.exportKey) else { return false }
            let mk = KernelCrypto.randomKey()
            let wrappedMk = try KernelCrypto.wrapMasterKey(mk, kek: KernelCrypto.kek(exportKey: exportKey, target: "VAULT"))
            var keys: [KernelCategory: SymmetricKey] = [:]
            var wrapped: [KernelService.WrappedCategory] = []
            for category in KernelCategory.allCases {
                let ck = KernelCrypto.randomKey()
                keys[category] = ck
                wrapped.append(.init(category: category, wrappedKey: try KernelCrypto.wrapCategoryKey(ck, with: mk, category: category.rawValue)))
            }
            let grant = try await service.setupFinish(registrationRecord: fin.record, wrappedMasterKey: wrappedMk, categories: wrapped)
            adopt(grant: grant, masterKey: mk, categoryKeys: keys)
            await refresh()
            return true
        } catch {
            lastError = Self.message(for: error)
            return false
        }
    }

    // MARK: - Ouverture (N3, N9)

    enum UnlockOutcome: Equatable {
        case opened
        case wrong(KernelLockInfo)
        case paused(Date)
        case destroyed
        case error(String)
    }

    func unlock(code: String, category: KernelCategory? = nil) async -> UnlockOutcome {
        guard let opaque else { return .error(Self.message(for: KernelServiceError.unavailable)) }
        isWorking = true
        defer { isWorking = false }
        let target = category?.rawValue ?? "VAULT"
        do {
            let login = try await opaque.startLogin(code: code)
            let started = try await service.unlockStart(target: target, startLoginRequest: login.request, session: category == nil ? nil : sessionToken)
            guard let done = try await opaque.finishLogin(code: code, state: login.state, response: started.loginResponse) else {
                return await outcome(of: await service.unlockAbort(loginId: started.loginId))
            }
            let grant = try await service.unlockFinish(loginId: started.loginId, finishLoginRequest: done.finishRequest, session: category == nil ? nil : sessionToken)
            guard let exportKey = Data(base64URLKernel: done.exportKey) else { return .error("") }
            try open(grant: grant, exportKey: exportKey, category: category)
            await refresh()
            return .opened
        } catch let error as KernelServiceError {
            return await outcome(of: error)
        } catch {
            return .error(Self.message(for: error))
        }
    }

    private func outcome(of error: KernelServiceError) async -> UnlockOutcome {
        await refresh()
        switch error {
        case .wrongCode(let failure):
            if failure.destroyed { return .destroyed }
            if let until = failure.lockedUntil, until > Date() { return .paused(until) }
            let plan = KernelAttemptPolicy.attemptsBeforeNextConsequence(failures: failure.consecutiveFailures)
            return .wrong(KernelLockInfo(
                failures: failure.consecutiveFailures,
                attemptsBeforeNextConsequence: failure.attemptsBeforeNextConsequence,
                nextConsequenceIsDestroy: plan.consequence == .destroy,
                nextPause: plan.lockFor,
                nextFailureDestroys: failure.nextFailureDestroys))
        case .locked(let until, _):
            return .paused(until ?? Date().addingTimeInterval(3_600))
        case .destroyed:
            return .destroyed
        default:
            return .error(Self.message(for: error))
        }
    }

    private func open(grant: KernelSessionGrant, exportKey: Data, category: KernelCategory?) throws {
        if let category {
            guard let mk = masterKey, let wrapped = grant.categories?.first(where: { $0.category == category })?.wrappedKey else { return }
            let wrapping = KernelCrypto.ownCategoryWrappingKey(masterKey: mk, categoryExportKey: exportKey, category: category.rawValue)
            categoryKeys[category] = try KernelCrypto.unwrapCategoryKey(wrapped, with: wrapping, category: category.rawValue)
            openedCategories.insert(category)
            sessionExpiresAt = grant.expiresAt
            return
        }
        guard let wrappedMk = grant.wrappedMasterKey else { return }
        let mk = try KernelCrypto.unwrapMasterKey(wrappedMk, kek: KernelCrypto.kek(exportKey: exportKey, target: "VAULT"))
        var keys: [KernelCategory: SymmetricKey] = [:]
        for key in grant.categories ?? [] {
            guard key.mode == .inherited, let wrapped = key.wrappedKey else { continue }
            keys[key.category] = try KernelCrypto.unwrapCategoryKey(wrapped, with: mk, category: key.category.rawValue)
        }
        adopt(grant: grant, masterKey: mk, categoryKeys: keys)
    }

    private func adopt(grant: KernelSessionGrant, masterKey: SymmetricKey, categoryKeys: [KernelCategory: SymmetricKey]) {
        self.masterKey = masterKey
        self.categoryKeys = categoryKeys
        self.sessionToken = grant.sessionToken
        self.sessionExpiresAt = grant.expiresAt
        self.openedCategories = Set(categoryKeys.keys)
        phase = .open
    }

    // MARK: - Verrouillage

    func lock() async {
        if let token = sessionToken { await service.lock(session: token) }
        forgetKeys()
        await refresh()
    }

    /// Efface toute clé et tout manifeste déchiffré de la mémoire.
    func forgetKeys() {
        masterKey = nil
        categoryKeys = [:]
        sessionToken = nil
        sessionExpiresAt = nil
        openedCategories = []
        entries = [:]
        KernelThumbnailCache.shared.removeAll()
        if phase == .open { phase = .loading }
    }

    func scenePhaseChanged(_ newPhase: ScenePhase) {
        switch newPhase {
        case .background:
            backgroundedAt = Date()
            if autoLockSeconds == 0 { Task { await lock() } }
        case .active:
            if let at = backgroundedAt, Date().timeIntervalSince(at) >= TimeInterval(autoLockSeconds) {
                Task { await lock() }
            }
            backgroundedAt = nil
        default:
            break
        }
    }

    // MARK: - Session

    func session() throws -> String {
        guard let token = sessionToken, let until = sessionExpiresAt, until > Date() else {
            forgetKeys()
            throw KernelServiceError.sessionRequired
        }
        return token
    }

    func key(for category: KernelCategory) throws -> SymmetricKey {
        guard let key = categoryKeys[category] else { throw KernelCategoryClosed(category: category) }
        return key
    }

    var masterKeyIfOpen: SymmetricKey? { masterKey }

    func didTouchSession(until: Date) { sessionExpiresAt = until }

    func setEntries(_ list: [KernelEntry], for category: KernelCategory) { entries[category] = list }

    func handle(_ error: Error) {
        if case KernelServiceError.sessionRequired = error { forgetKeys(); Task { await refresh() } }
        lastError = Self.message(for: error)
    }

    static func message(for error: Error) -> String {
        switch error {
        case KernelServiceError.unavailable:
            return String(localized: "kernel.error.unavailable", defaultValue: "My Kernel n'est pas disponible pour le moment.")
        case KernelServiceError.sessionRequired:
            return String(localized: "kernel.error.locked", defaultValue: "Ton Kernel s'est verrouillé. Ouvre-le à nouveau.")
        case KernelServiceError.invalidPassword:
            return String(localized: "kernel.error.password", defaultValue: "Mot de passe du compte incorrect.")
        case is KernelCategoryClosed:
            return String(localized: "kernel.error.categoryClosed", defaultValue: "Cette catégorie a son propre code.")
        case KernelServiceError.destroyed:
            return String(localized: "kernel.error.destroyed", defaultValue: "Ce Kernel a été détruit.")
        default:
            return String(localized: "kernel.error.generic", defaultValue: "Une erreur est survenue. Réessaie.")
        }
    }
}
