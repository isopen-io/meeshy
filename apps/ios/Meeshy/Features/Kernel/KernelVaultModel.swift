import CryptoKit
import Foundation
import MeeshySDK
import SwiftUI

/// L'état du Kernel vu par l'app : ce que l'écran rend à chaque instant.
nonisolated enum KernelPhase: Equatable {
    case loading
    case unavailable
    case intro
    case locked(KernelLockInfo)
    /// `interrupted` : des ouvertures interrompues, aucun code faux (#26535).
    case pausedUntil(Date, failures: Int, interrupted: Bool = false)
    case destroyed(at: Date?, cause: KernelErasureCause)
    case open
    case failed(String)
}

/// Pourquoi un Kernel a été effacé. Une raison absente ou inconnue ne se prête à personne.
nonisolated enum KernelErasureCause: Equatable {
    case failures, request, unknown

    init(reason: String?) {
        self = switch reason {
        case "FAILURES": .failures
        case "USER_REQUEST", "EMAIL_LINK": .request
        default: .unknown
        }
    }
}

nonisolated struct KernelLockInfo: Equatable {
    var failures: Int
    var attemptsBeforeNextConsequence: Int
    var nextConsequenceIsDestroy: Bool
    var nextPause: TimeInterval
    var nextFailureDestroys: Bool
}

/// Ce que le pavé dit d'un essai retenu ici, ou refusé par la passerelle.
enum KernelUnlockVerdict {
    /// Ce qui retient un code, l'état tout juste relu ; `nil` : il peut partir (#26547). `isRead` faux : l'état n'a pas répondu,
    /// rien ne dit si cet essai serait le dernier.
    static func heldBack(in phase: KernelPhase, _ info: KernelLockInfo, isRead: Bool, lastTryAccepted: Bool) -> KernelUnlockOutcome? {
        let unknown = phase == .unavailable ? KernelServiceError.unavailable : KernelServiceError.server(status: 0)
        guard isRead else { return .error(KernelVaultModel.message(for: unknown)) }
        switch phase {
        case .locked, .open: return info.nextFailureDestroys && !lastTryAccepted ? .lastTry : nil
        case .pausedUntil(let until, _, _): return .paused(until)
        case .destroyed: return .destroyed
        case .loading, .unavailable, .intro, .failed: return .error(KernelVaultModel.message(for: unknown))
        }
    }

    static func outcome(of error: KernelServiceError) -> KernelUnlockOutcome {
        switch error {
        case .wrongCode(let failure):
            if failure.destroyed { return .destroyed }
            if let until = failure.lockedUntil, until > Date() { return .paused(until) }
            return .wrong(KernelLockInfo(failure))
        case .locked(let until, _):
            return .paused(until ?? Date().addingTimeInterval(3_600))
        case .destroyed:
            return .destroyed
        default:
            return .error(KernelVaultModel.message(for: error))
        }
    }
}

private extension KernelSessionGrant {
    /// Les clés des dossiers qui héritent du code du coffre.
    func inheritedKeys(under masterKey: SymmetricKey) throws -> [KernelCategory: SymmetricKey] {
        var keys: [KernelCategory: SymmetricKey] = [:]
        for key in categories ?? [] {
            guard key.mode == .inherited, let wrapped = key.wrappedKey else { continue }
            keys[key.category] = try KernelCrypto.unwrapCategoryKey(wrapped, with: masterKey, category: key.category.rawValue)
        }
        return keys
    }
}

private extension KernelLockInfo {
    init(_ failure: KernelUnlockFailure) {
        let plan = KernelAttemptPolicy.attemptsBeforeNextConsequence(failures: failure.consecutiveFailures)
        self.init(failures: failure.consecutiveFailures, attemptsBeforeNextConsequence: failure.attemptsBeforeNextConsequence,
                  nextConsequenceIsDestroy: plan.consequence == .destroy, nextPause: plan.lockFor, nextFailureDestroys: failure.nextFailureDestroys)
    }
}

/// Une catégorie à code propre pas encore ouverte dans cette session : on
/// demande son code (N9), on ne verrouille pas tout le coffre.
struct KernelCategoryClosed: Error, Equatable {
    let category: KernelCategory
}

/// Le Kernel a été quitté pendant l'opération : ce qu'elle rapporte est jeté.
nonisolated struct KernelLeftDuringOperation: Error, Equatable {}

/// L'issue d'une création (N1). Quitter pendant la création laisse un coffre
/// qui EXISTE côté serveur : on le dit, on ne le présente pas comme un refus.
/// `unconfirmed` : la requête finale est partie et sa réponse s'est perdue
/// (transport) — seul cas où l'état relu peut dire « créé par moi ». Un refus
/// de la passerelle (dont un Kernel déjà créé ailleurs) est `failed`.
enum KernelCreateOutcome: Equatable {
    case created
    case createdButLocked
    case unconfirmed
    case failed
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
/// s'effacent sur-le-champ quand on SORT du Kernel (feuille fermée, passage en
/// arrière-plan, verrouillage manuel) ou à tout `kernel:state` venu d'un autre
/// appareil ; la session serveur est révoquée dans la foulée. Seul délai : celui
/// qu'on règle pour aller dans les Chats, sans clé maîtresse (`reduce`, D7).
@MainActor
final class KernelVaultModel: ObservableObject {
    @Published private(set) var phase: KernelPhase = .loading { didSet { KernelTrace.note(.phase(from: oldValue, to: phase), epoch: epoch) } }
    /// Ce qui a refermé ce Kernel la dernière fois ; `nil` une fois rouvert.
    private(set) var closedBy: KernelExit?
    @Published private(set) var status: KernelStatus? {
        didSet {
            statusReads += 1
            if let status { keptAvailability.learn(status) }
        }
    }
    /// L'époque des réponses : chaque état posé, même identique au précédent.
    /// Le pavé N3 y lit qu'une relecture a abouti et que l'hôte fait foi.
    @Published private(set) var statusReads = 0
    @Published private(set) var entries: [KernelCategory: [KernelEntry]] = [:]
    /// Les ajouts sans code qui ne s'ouvrent pas : sans contenu, mais dits.
    @Published private(set) var unreadableDeposits: [KernelCategory: [KernelItemRow]] = [:]
    /// Ce qu'on vient de choisir pour « Demander le code à chaque ajout », tant que la passerelle n'a pas répondu.
    @Published var pendingCodeOnAdd: Bool?
    @Published private(set) var openedCategories: Set<KernelCategory> = []
    @Published var isWorking = false
    /// La porte du coffre pendant `unlock` (#26080) : posée par chaque étape franchie, refermée à tout refus et à la sortie.
    @Published private(set) var door: KernelVaultDoor = .closed
    /// Le code que `door` raconte : celui d'un dossier, ou du coffre (`nil`).
    private var doorTarget: KernelCategory?

    /// La porte au-dessus du pavé de CE code : fermée tant que c'est un autre code qui l'a ouverte.
    func door(above target: KernelCategory?) -> KernelVaultDoor { target == doorTarget ? door : .closed }
    @Published var lastError: String?
    /// Les médias dont la validation est partie sans réponse : on ne sait pas s'ils sont rangés.
    var uncertain: Set<UUID> = []
    /// Les éléments retirés depuis l'ouverture, dans l'ordre : une liste partie avant un retrait n'en ramène aucun (#24586).
    private(set) var removed: [String] = []
    /// Le coffre a été créé pendant qu'on quittait le Kernel : le pavé
    /// d'ouverture le dit, jusqu'à la prochaine ouverture.
    @Published private(set) var createdWhileLeaving = false
    /// L'assistant de création a quitté la bienvenue : chaque hôte le garde
    /// monté jusqu'à sa fin, même quand le coffre, créé, passe à `.open` (N2c).
    @Published var setupInProgress = false
    /// L'assistant lui-même (N0 → N2d), EN MÉMOIRE : il survit au démontage de
    /// la vue qui le montre (autre source, autre onglet), et chaque sortie du
    /// Kernel le ramène à ce qui a encore un sens (`setupPageLeft`).
    @Published var setupFlow = KernelSetupFlow()
    /// La création en vol, portée par le modèle : la tâche d'une vue démontée ne la coupe pas.
    var setupCreation: Task<Void, Never>?
    /// La réponse de création s'est perdue et aucun écho de NOTRE origine n'est
    /// arrivé : le Kernel trouvé peut venir d'un autre appareil, le pavé le dit.
    @Published var creationUnconfirmed = false
    /// Les dossiers en cours de lecture (#23824) : une grille vide qui se remplit n'est pas un dossier vide.
    @Published private(set) var listing: Set<KernelCategory> = []
    /// L'app est passée en arrière-plan et n'est pas revenue (#23671) : aucune ouverture ni création ne part.
    /// Un code soumis après coup (le battement du dernier point) ne consomme pas d'essai et n'ouvre rien.
    private(set) var isAway = false
    /// Les messages gardés, tels que lus (#26055) : déchiffrés, donc effacés avec les clés.
    @Published var keptShelf = KernelKeptShelf()

    /// Les durées et les affiches lues ici, faute d'être dans le manifeste : une relecture les garde.
    var shownReading = KernelShownReading()

    let service: any KernelServiceProviding
    let alertPosition: KernelAlertPositionSource
    let keptService: any KernelKeptServiceProviding
    let keptAvailability: KernelKeptAvailability
    let opaque: (any KernelOpaqueClient)?
    let thumbnails: KernelThumbnailCache
    let deposits: KernelDepositRing
    private var masterKey: SymmetricKey?
    /// Quitté vers les Chats pour un temps (D7) : ouvert SANS clé maîtresse, jusqu'à cette échéance s'il reste dehors.
    @Published private var reducedUntil: ContinuousClock.Instant?
    private var categoryKeys: [KernelCategory: SymmetricKey] = [:]
    /// La clé du dossier des messages gardés : il s'ouvre avec le coffre et n'a jamais de code propre.
    private var keptKey: SymmetricKey?
    private var sessionToken: String?
    /// Le compte qui a ouvert ce coffre, et celui de l'app à l'instant : s'ils diffèrent, rien ne se garde ni ne se lit.
    private(set) var sessionAccount: String?
    let account: @MainActor () -> String?
    private var sessionExpiresAt: Date?
    /// Avance à chaque sortie : une opération encore en vol quand on sort
    /// (ouverture, création, liste, lecture, ajout) n'adopte ni ne publie rien.
    @Published private(set) var epoch = 0
    /// K3 — la minute des dossiers à code propre dont on vient de sortir.
    var categoryGrace = KernelCategoryGrace()
    var graceExpiry: Task<Void, Never>?
    /// L'essai de code d'un dossier en vol : il se sert de la session du coffre.
    private var verification: Task<Void, Never>?
    /// Un essai sans réponse ne retient pas la révocation plus longtemps : elle part dans le temps que l'arrière-plan accorde.
    var verificationPatience: Duration = .seconds(15)
    /// Les `kernel:state` que cet appareil vient de provoquer.
    var ownEchoes = KernelOwnEchoes()
    private let backgroundTasks: any BackgroundTaskScheduling
    private let revocations: KernelRevocations
    /// Les sessions dont la révocation est partie ou attend son tour.
    private var revoking: Set<String> = []

    init(service: any KernelServiceProviding = KernelService.shared,
         opaque: (any KernelOpaqueClient)? = KernelOpaqueProvider.current,
         thumbnails: KernelThumbnailCache = .shared,
         backgroundTasks: any BackgroundTaskScheduling = UIApplicationBackgroundTaskScheduler(),
         keptService: any KernelKeptServiceProviding = KernelService.shared,
         keptAvailability: KernelKeptAvailability = .shared,
         revocations: KernelRevocations = .shared,
         deposits: KernelDepositRing = KernelDepositRing(), alertPosition: KernelAlertPositionSource = KernelAlertPositionSource(),
         account: @escaping @MainActor () -> String? = { AuthManager.shared.activeAccountId }) {
        self.service = service
        self.opaque = opaque
        self.thumbnails = thumbnails
        self.backgroundTasks = backgroundTasks
        self.keptService = keptService
        self.keptAvailability = keptAvailability
        self.revocations = revocations
        self.deposits = deposits
        self.alertPosition = alertPosition
        self.account = account
        deposits.masterKey = { [weak self] in self?.masterKey }
        deposits.folderKeys = { [weak self] in self?.folderKeys ?? [:] }
        deposits.proved = { [weak self] in self?.depositKeyProved(for: $0) }
        revocations.enroll(self)
    }

    /// Une deinit isolée au MainActor tue xctest au démontage (Swift #85663).
    nonisolated deinit {}

    var isAvailable: Bool { opaque != nil }
    var isOpen: Bool { phase == .open }
    /// Rouvert sans son code : on lit et on garde ; réglages, codes et dossiers à code propre le redemandent.
    var isReduced: Bool { reducedUntil != nil }
    private var holdsKeys: Bool { (masterKey != nil || isReduced) && sessionToken != nil }

    func mode(of category: KernelCategory) -> KernelCategoryMode {
        status?.categories?.first { $0.category == category }?.mode ?? .inherited
    }

    func count(of category: KernelCategory) -> Int {
        servedCount(of: category) ?? 0
    }

    /// Le compte que la passerelle sert pour un dossier ; `nil` tant qu'elle ne l'a pas dit.
    func servedCount(of category: KernelCategory) -> Int? {
        status?.categories?.first { $0.category == category }?.itemCount
    }

    func isReadable(_ category: KernelCategory) -> Bool { categoryKeys[category] != nil }

    /// Le compteur du COFFRE (L2) : le code d'une catégorie le partage.
    var lockInfo: KernelLockInfo { status.map(Self.lockInfo(for:)) ?? KernelLockInfo(failures: 0, attemptsBeforeNextConsequence: 0, nextConsequenceIsDestroy: false, nextPause: 0, nextFailureDestroys: false) }

    // MARK: - État

    /// `true` : l'état a été relu. Demandé sous un compte qui a changé depuis, il ne dit rien de sûr, ni de l'un ni de l'autre : rien
    /// ne s'en écrit.
    @discardableResult
    func refresh() async -> Bool {
        guard opaque != nil else { phase = .unavailable; return false }
        let owner = account()
        do {
            let status = try await service.status()
            guard account() == owner else {
                if case .loading = phase { phase = .failed(Self.message(for: CancellationError())) }
                return false
            }
            deposits.read(status, account: owner)
            self.status = status
            phase = Self.phase(for: status, isOpen: holdsKeys)
            return true
        } catch KernelServiceError.unavailable where account() == owner {
            phase = .unavailable
        } catch {
            if case .loading = phase { phase = .failed(Self.message(for: error)) }
        }
        return false
    }

    /// N4 — la pause est finie : l'horloge de l'appareil rend le pavé d'abord, hors ligne compris (#24575). La relecture qui
    /// suit garde le dernier mot : une pause prolongée ailleurs reste une pause.
    func pauseElapsed(now: Date = Date()) async {
        if case .pausedUntil = phase, let status {
            phase = Self.phase(for: status, isOpen: holdsKeys, now: now)
        }
        await refresh()
    }

    static func phase(for status: KernelStatus, isOpen: Bool, now: Date = Date()) -> KernelPhase { .of(status, isOpen: isOpen, now: now) }

    static func lockInfo(for status: KernelStatus) -> KernelLockInfo { KernelLockInfo(status) }

    // MARK: - Création (N1)

    /// `kind` : la forme choisie, pour que le pavé s'ouvre dedans la prochaine fois (#22929).
    func create(code: String, kind: KernelCodeKind? = nil) async -> KernelCreateOutcome {
        guard let opaque, !isAway else { return .failed }
        isWorking = true
        defer { isWorking = false }
        let startedAt = epoch
        var finishSent = false
        var origin: String?
        do {
            let reg = try await opaque.startRegistration(code: code)
            let started = try await service.setupStart(registrationRequest: reg.request)
            let fin = try await opaque.finishRegistration(code: code, state: reg.state, response: started.registrationResponse)
            guard let exportKey = Data(base64URLKernel: fin.exportKey) else { return .failed }
            let mk = KernelCrypto.randomKey()
            let door = KernelCodeDoor.vault(masterKey: mk)
            var keys: [KernelCategory: SymmetricKey] = [:]
            var wrapped: [KernelService.WrappedCategory] = []
            for category in KernelCategory.allCases {
                let ck = KernelCrypto.randomKey()
                keys[category] = ck
                wrapped.append(.init(category: category, wrappedKey: try KernelCrypto.wrapCategoryKey(ck, with: mk, category: category.rawValue)))
            }
            let proposal = KernelSetupProposal(registrationRecord: fin.record, wrappedMasterKey: try door.wrap(exportKey: exportKey),
                                               categories: wrapped, epoch: started.epoch, codeKind: kind)
            let login = try await opaque.startLogin(code: code)
            let trial = try await service.setupTrial(proposal, startLoginRequest: login.request)
            let proof = try await trial?.prove(door, code: code, state: login.state, with: opaque)
            try trial?.proveFolders(keys, masterKey: mk)
            let echo = expectOwnEcho("created")
            origin = echo
            finishSent = true
            let grant = try await service.setupFinish(proposal, origin: echo, proof: proof)
            guard epoch == startedAt else {
                await revoke(grant.sessionToken).value
                createdWhileLeaving = true
                await refresh()
                return .createdButLocked
            }
            adopt(grant: grant, masterKey: mk, categoryKeys: keys)
            KernelStay.none.store(for: account())
            await refresh()
            return .created
        } catch {
            lastError = Self.message(for: error)
            guard finishSent, Self.mayHaveBeenApplied(error) else {
                if let origin { cancelOwnEcho(origin) }
                return .failed
            }
            // L'écho de cette origine, déjà là ou à venir, prouve que la création était la nôtre.
            creationUnconfirmed = !(origin.map(ownEchoes.wasAbsorbed) ?? false)
            return .unconfirmed
        }
    }

    /// Après l'envoi de setupFinish, seule une réponse de la passerelle qui
    /// REFUSE prouve que rien n'a été créé. Un transport coupé, une annulation,
    /// une réponse illisible ou un 5xx (Traefik en délai dépassé, exception
    /// après l'écriture) peuvent suivre une création appliquée : on relit l'état.
    nonisolated static func mayHaveBeenApplied(_ error: Error) -> Bool {
        switch error as? KernelServiceError {
        case nil, .unavailable: return true
        case .server(let status): return status >= 500 || status == 0
        default: return false
        }
    }

    /// Les codes propres choisis à la création (N2b), appliqués un par un ; rend
    /// ceux qui ne l'ont PAS été, pour qu'aucun ne se perde en silence.
    func applyOwnCodes(_ codes: [KernelCategory: String]) async -> [KernelCategory: String] {
        var remaining = codes
        for (category, own) in codes.sorted(by: { $0.key.rawValue < $1.key.rawValue }) where isOpen {
            if await setOwnCode(own, for: category) { remaining[category] = nil }
        }
        return remaining
    }

    // MARK: - Ouverture (N3, N9)

    typealias UnlockOutcome = KernelUnlockOutcome

    /// `warmsRecents` (#23671, #23824) : le coffre ouvert déchiffre la première page de chaque dossier AVANT de se
    /// dire ouvert — le pavé ondule pendant ce temps, et l'accueil paraît rempli ; il lit le reste ensuite.
    /// `forKeeping` : le code ne sert qu'à garder. `accepted` : appelé quand la porte s'entrouvre. `lastTryAccepted` :
    /// l'avertissement du dernier essai vient d'être accepté ; sans lui, cet essai-là ne part pas (`.lastTry`).
    func unlock(code: String, category: KernelCategory? = nil, warmsRecents: Bool = false, forKeeping: Bool = false,
                lastTryAccepted: Bool = false, accepted: () -> Void = {}) async -> UnlockOutcome {
        guard let opaque else { return .error(Self.message(for: KernelServiceError.unavailable)) }
        guard !isAway, category == nil || !isReduced else { return .error(Self.message(for: KernelServiceError.sessionRequired)) }
        isWorking = true
        doorTarget = category
        door = .checking
        var isOpened = false
        defer {
            isWorking = false
            if !isOpened { door = .closed }
        }
        let startedAt = epoch
        let owner = account()
        let session = category == nil ? nil : sessionToken
        do {
            // L'état se relit pendant le calcul du code : une lecture par ouverture, et rien n'est parti avant sa réponse.
            async let refusal = heldBack(lastTryAccepted: lastTryAccepted)
            let login = try await opaque.startLogin(code: code)
            let held = await refusal
            guard epoch == startedAt, account() == owner else {
                // Quitté, sa session est déjà révoquée ; fermé par un autre appareil, elle ne l'est par personne.
                if closedBy == .stateChanged, let session { await revokeLeftBehind(session) }
                return .error(Self.message(for: KernelServiceError.sessionRequired))
            }
            if let held { return held }
            let (grant, opened) = try await verify(code, login, target: category?.rawValue ?? "VAULT", session: session, with: opaque)
            guard epoch == startedAt, !isAway else {
                KernelTrace.note(.unlockDropped(startedAt: startedAt), epoch: epoch)
                await revokeLeftBehind(grant.sessionToken)
                await refresh()
                return .error(Self.message(for: KernelServiceError.sessionRequired))
            }
            guard let exportKey = Data(base64URLKernel: opened) else { return .error("") }
            try open(grant: grant, exportKey: exportKey, category: category, announces: !warmsRecents)
            convertDeposits(forKeeping: forKeeping)
            let holdsTheKey = category.map { openedCategories.contains($0) } ?? (masterKey != nil)
            if holdsTheKey {
                door = .ajar
                accepted()
            }
            if warmsRecents {
                await decodeEverything(firstPagesOnly: true) { [weak self] done, total in
                    guard let self, self.epoch == startedAt else { return }
                    self.door = .reading(done, of: total)
                }
                guard epoch == startedAt else { return .error(Self.message(for: KernelServiceError.sessionRequired)) }
            }
            // Les clés sont là et ce qui devait se lire est lu. Un code juste a remis les essais à zéro : rien à relire.
            if holdsTheKey { door = .opening(1) }
            status = status?.afterRightCode()
            if masterKey != nil, case .locked = phase { phase = .open }
            isOpened = holdsTheKey && masterKey != nil
            return .opened
        } catch {
            if epoch != startedAt, let session { await revokeLeftBehind(session) }
            guard let error = error as? KernelServiceError else { return .error(Self.message(for: error)) }
            return await outcome(of: error, under: owner)
        }
    }

    /// L'état se relit avant tout envoi de code, du coffre comme d'un dossier : un autre appareil a pu épuiser les essais.
    private func heldBack(lastTryAccepted: Bool) async -> UnlockOutcome? {
        let isRead = await refresh()
        return KernelUnlockVerdict.heldBack(in: phase, lockInfo, isRead: isRead, lastTryAccepted: lastTryAccepted)
    }

    /// Le Kernel s'est refermé pendant l'essai : la session dont il se servait ne reste ouverte nulle part. Celle que
    /// `leave()` révoque déjà ne se révoque pas deux fois ; un verrou venu d'ailleurs, lui, n'a révoqué personne.
    private func revokeLeftBehind(_ token: String) async {
        guard token != sessionToken, !revoking.contains(token) else { return }
        await revoke(token).value
    }

    /// Un code envoyé se vérifie jusqu'au bout, écran fermé ou app en arrière-plan : un essai sans fin compte comme
    /// une ouverture interrompue, et plusieurs peuvent imposer une pause. L'appelant décide ensuite s'il reste quelque chose à ouvrir.
    private func verify(_ code: String, _ login: (state: String, request: String), target: String, session: String?,
                        with opaque: KernelOpaqueClient) async throws -> (grant: KernelSessionGrant, exportKey: String) {
        let service = service
        let startedAt = epoch
        let lease = BackgroundTaskLease(scheduler: backgroundTasks, name: "kernel.unlock")
        let check = Task { () async throws -> (grant: KernelSessionGrant, exportKey: String) in
            defer { lease.end() }
            // Quitté avant que cette tâche ne commence : rien n'est encore parti, aucun essai ne se compte.
            guard epoch == startedAt else { throw KernelServiceError.sessionRequired }
            let started = try await service.unlockStart(target: target, startLoginRequest: login.request, session: session)
            guard let done = try await opaque.finishLogin(code: code, state: login.state, response: started.loginResponse) else {
                throw await service.unlockAbort(loginId: started.loginId, position: alertPosition.position(for: status))
            }
            return (try await service.unlockFinish(loginId: started.loginId, finishLoginRequest: done.finishRequest, session: session,
                                                   position: alertPosition.position(for: status)), done.exportKey)
        }
        if session != nil { verification = Task { _ = await check.result } }
        defer { verification = nil }
        return try await check.value
    }

    /// `owner` : le compte de l'essai. Sa pause ou son effacement ne se montre pas sous un autre.
    private func outcome(of error: KernelServiceError, under owner: String?) async -> UnlockOutcome {
        if await !refresh(), account() == owner, let served = KernelPhase.served(by: error, isOpen: holdsKeys) { phase = served }
        return KernelUnlockVerdict.outcome(of: error)
    }

    private func open(grant: KernelSessionGrant, exportKey: Data, category: KernelCategory?, announces: Bool = true) throws {
        if let category {
            guard let mk = masterKey, let wrapped = grant.categories?.first(where: { $0.category == category })?.wrappedKey else { return }
            let wrapping = KernelCrypto.ownCategoryWrappingKey(masterKey: mk, categoryExportKey: exportKey, category: category.rawValue)
            categoryKeys[category] = try KernelCrypto.unwrapCategoryKey(wrapped, with: wrapping, category: category.rawValue)
            openedCategories.insert(category)
            sessionExpiresAt = grant.expiresAt
            if let sessionToken { deposits.opened(grant, session: sessionToken, account: sessionAccount, opensVault: false) }
            return
        }
        guard let wrappedMk = grant.wrappedMasterKey else { return }
        let mk = try KernelCrypto.unwrapMasterKey(wrappedMk, kek: KernelCrypto.kek(exportKey: exportKey, target: "VAULT"))
        adopt(grant: grant, masterKey: mk, categoryKeys: try grant.inheritedKeys(under: mk), announces: announces)
    }

    /// `announces: false` garde la phase : l'appelant dit le coffre ouvert une fois son préchargement fait.
    private func adopt(grant: KernelSessionGrant, masterKey: SymmetricKey, categoryKeys: [KernelCategory: SymmetricKey],
                       announces: Bool = true) {
        // Une session encore tenue (une garde réduite à ses dossiers) ne reste jamais orpheline côté serveur.
        if let previous = sessionToken, previous != grant.sessionToken { _ = revoke(previous) }
        self.masterKey = masterKey
        reducedUntil = nil
        self.categoryKeys = categoryKeys
        self.keptKey = KernelKeptFolder.key(in: grant, masterKey: masterKey)
        self.sessionToken = grant.sessionToken
        self.sessionAccount = account()
        self.sessionExpiresAt = grant.expiresAt
        self.openedCategories = Set(categoryKeys.keys)
        (createdWhileLeaving, creationUnconfirmed, closedBy) = (false, false, nil)
        deposits.opened(grant, session: grant.sessionToken, account: sessionAccount, opensVault: true)
        if announces { phase = .open }
    }

    // MARK: - Verrouillage

    func lock() async {
        // Quitter une page dont le Kernel n'était pas ouvert ne verrouille rien.
        if sessionToken != nil { NotificationCenter.default.post(name: .kernelLockedHere, object: nil) }
        await leave().value
        await refresh()
    }

    /// Sortir du Kernel : les clés s'effacent AVANT tout retour à la boucle
    /// d'événements, puis la session serveur est révoquée sous une tâche
    /// d'arrière-plan, pour que la requête parte avant la suspension. La tâche
    /// rendue permet d'attendre la révocation ; un hôte qui disparaît ne l'attend pas.
    @discardableResult
    func leave(_ why: KernelExit = .left) -> Task<Void, Never> {
        let token = sessionToken
        let verification = verificationToAwait
        forgetKeys(why)
        guard let token else { return Task {} }
        return revoke(token, after: verification)
    }

    /// Sort du Kernel sans avoir gardé `parcel` : son texte et ses clés s'effacent d'abord, puis le dépôt qu'un essai
    /// coupé a pu laisser se retire, sous la session qui se révoque ensuite.
    @discardableResult
    func leave(abandoning parcel: KernelKeptParcel, saying: @escaping @MainActor (KernelKeptOutcome) -> Void = { _ in }) -> Task<Void, Never> {
        let known = parcel.draft.discard()
        let folder = try? heldKeptFolder()
        let token = sessionToken
        let verification = verificationToAwait
        forgetKeys(.left)
        guard let token else {
            saying(known)
            return Task {}
        }
        return revoke(token, after: verification) { saying(await folder?.abandon(parcel.draft) ?? known) }
    }

    /// L'essai que la révocation laisse finir ; aucun quand le compte a déjà changé.
    private var verificationToAwait: Task<Void, Never>? { sessionAccount == account() ? verification : nil }

    /// Révoque une session serveur sous une tâche d'arrière-plan bornée, une fois fini l'essai qui s'en sert.
    /// `last` : ce qui se fait encore sous cette session. La déconnexion écourte l'attente (`KernelRevocations`).
    private func revoke(_ token: String, after verification: Task<Void, Never>? = nil,
                        last: (@MainActor () async -> Void)? = nil) -> Task<Void, Never> {
        let service = service, limit = verificationPatience, patience = KernelPatience()
        let lease = BackgroundTaskLease(scheduler: backgroundTasks, name: "kernel.lock")
        revoking.insert(token)
        let revocation = Task {
            await last?()
            if let verification { await patience.wait(for: verification, atMost: limit) }
            await service.lock(session: token)
            revoking.remove(token)
            lease.end()
        }
        revocations.follow(revocation, waitingWith: patience)
        return revocation
    }

    /// Un code va se saisir : la porte ouverte par l'essai précédent (celui du coffre, avant celui d'un dossier) se referme.
    func codePadAppeared() {
        guard !isWorking else { return }
        door = .closed
    }

    /// Efface toute clé et tout manifeste déchiffré de la mémoire.
    func forgetKeys(_ why: KernelExit) {
        let wasOpen = sessionToken != nil || masterKey != nil
        if wasOpen { closedBy = why }
        KernelTrace.note(.closed(why, wasOpen: wasOpen), epoch: epoch)
        epoch += 1
        door = .closed
        masterKey = nil
        reducedUntil = nil
        categoryKeys = [:]
        keptKey = nil
        keptShelf = KernelKeptShelf()
        (sessionToken, sessionAccount, sessionExpiresAt) = (nil, nil, nil)
        openedCategories = []
        entries = [:]
        shownReading.turn?.cancel()
        shownReading = KernelShownReading()
        unreadableDeposits = [:]
        deposits.forget()
        listing = []
        removed = []
        categoryGrace.reset()
        graceExpiry?.cancel()
        graceExpiry = nil
        thumbnails.removeAll()
        if phase == .open { phase = .loading }
        setupPageLeft()
    }

    /// L'arrière-plan verrouille sur-le-champ, y compris une ouverture encore en
    /// vol ; `inactive` (centre de contrôle, appel entrant) ne verrouille pas,
    /// le bouclier de confidentialité floute.
    @discardableResult
    func scenePhaseChanged(_ newPhase: ScenePhase) -> Task<Void, Never>? {
        if newPhase == .active { isAway = false }
        guard newPhase == .background else { return nil }
        isAway = true
        guard sessionToken != nil || masterKey != nil || isWorking else { return nil }
        let revocation = leave(.background)
        let refresh = Task { await revocation.value; await self.refresh() }
        return refresh
    }

    // MARK: - Session

    func session() throws -> String {
        guard let token = sessionToken, let until = sessionExpiresAt, until > Date() else {
            // Échue à l'horloge : personne d'autre ne relira l'état, l'écran resterait en chargement.
            if sessionToken != nil { Task { await refresh() } }
            forgetKeys(.sessionEnded)
            throw KernelServiceError.sessionRequired
        }
        return token
    }

    func key(for category: KernelCategory) throws -> SymmetricKey {
        guard let key = categoryKeys[category] else { throw KernelCategoryClosed(category: category) }
        return key
    }

    var masterKeyIfOpen: SymmetricKey? { masterKey }
    var keptKeyIfOpen: SymmetricKey? { keptKey }

    /// Les clés tenues, sous le nom que la passerelle donne à chaque dossier.
    private var folderKeys: [String: SymmetricKey] {
        var keys = Dictionary(uniqueKeysWithValues: categoryKeys.map { ($0.key.rawValue, $0.value) })
        keys[KernelKept.folder] = keptKey
        return keys
    }

    func holdKeptKey(_ key: SymmetricKey) {
        keptKey = key
        deposits.provision()
    }

    func didTouchSession(until: Date) { sessionExpiresAt = until }

    /// Referme des dossiers sans toucher au coffre : leur clé, leurs manifestes et leurs vignettes s'effacent.
    func closeCategories(_ categories: Set<KernelCategory>) {
        for category in categories {
            entries[category]?.forEach { thumbnails.remove($0.id) }
            categoryKeys[category] = nil
            shownReading.forget((entries[category] ?? []).map(\.id))
            entries[category] = nil
            unreadableDeposits[category] = nil
        }
        openedCategories.subtract(categories)
        deposits.followFolderKeys()
    }

    func setEntries(_ list: [KernelEntry], for category: KernelCategory) { entries[category] = shownReading.completing(list) }

    /// Retire ces éléments de ce qui est montré, et de toute liste déjà partie qui les tiendrait encore.
    func withdraw(_ ids: Set<String>, from category: KernelCategory) {
        removed += ids
        shownReading.forget(ids)
        for id in ids { thumbnails.remove(id) }
        if let shown = entries[category] { entries[category] = shown.filter { !ids.contains($0.id) } }
        if let rows = unreadableDeposits[category] { unreadableDeposits[category] = rows.filter { !ids.contains($0.id) } }
    }

    func setUnreadableDeposits(_ rows: [KernelItemRow], for category: KernelCategory) {
        guard unreadableDeposits[category] ?? [] != rows else { return }
        unreadableDeposits[category] = rows
    }

    func setListing(_ category: KernelCategory, _ isListing: Bool) {
        if isListing { listing.insert(category) } else { listing.remove(category) }
    }

    /// Sortir vers les Chats pour un temps (D7) : la clé maîtresse s'efface, restent celles des dossiers. Rend l'échéance.
    /// Un Kernel rouvert sans son code garde la première : aller et venir ne la repousse pas. `nil` : rien n'est ouvert.
    func reduce(until deadline: ContinuousClock.Instant, now: ContinuousClock.Instant) -> ContinuousClock.Instant? {
        guard isOpen, sessionToken != nil else { return nil }
        ownCodeFoldersLeft(now: now)
        masterKey = nil
        reducedUntil = min(reducedUntil ?? deadline, deadline)
        return reducedUntil
    }

    /// Moindre privilège (#23671) : une garde sans écran ne tient que les clés des dossiers qu'elle remplit.
    /// La clé maîtresse et les autres dossiers s'effacent ; la session reste, l'envoi en a besoin.
    func narrowKeys(to categories: Set<KernelCategory>, keepsMessages: Bool = false) {
        masterKey = nil
        if !keepsMessages { keptKey = nil }
        keptShelf = KernelKeptShelf()
        categoryKeys = categoryKeys.filter { categories.contains($0.key) }
        openedCategories.formIntersection(categories)
        entries.filter { !categories.contains($0.key) }.values.joined().forEach { thumbnails.remove($0.id) }
        shownReading = KernelShownReading()
        entries = entries.filter { categories.contains($0.key) }
        unreadableDeposits = unreadableDeposits.filter { categories.contains($0.key) }
        deposits.followFolderKeys()
    }

    func handle(_ error: Error) {
        guard !(error is KernelLeftDuringOperation) else { return }
        if case KernelServiceError.sessionRequired = error { forgetKeys(.sessionEnded); Task { await refresh() } }
        lastError = Self.message(for: error)
    }

    /// L'issue d'une écriture partie sous l'époque `sentAt` (#24521) : si on a quitté le Kernel depuis, elle ne touche ni
    /// les clés d'un coffre rouvert ni l'erreur affichée. `nil` : rien n'était encore parti, l'erreur est d'ici.
    func handle(_ error: Error, sentAt: Int?) {
        guard sentAt == nil || sentAt == epoch else { return }
        handle(error)
    }

    static func message(for error: Error) -> String { KernelErrorWords.message(for: error) }
}

/// Attendre une tâche, mais pas plus que le temps donné, ni après une annulation. La tâche, elle, continue.
@MainActor
final class KernelPatience {
    nonisolated deinit {}
    private var waiting: CheckedContinuation<Void, Never>?
    private var isOver = false

    func wait(for task: Task<Void, Never>, atMost limit: Duration) async {
        let limitReached = Task { @MainActor in
            do { try await Task.sleep(for: limit) } catch { return }
            end()
        }
        Task { @MainActor in
            await task.value
            limitReached.cancel()
            end()
        }
        await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                guard !isOver else { return continuation.resume() }
                waiting = continuation
            }
        } onCancel: {
            Task { @MainActor in self.end() }
        }
        limitReached.cancel()
    }

    /// Plus d'attente, celle en cours comme celle qui allait commencer.
    func end() {
        isOver = true
        waiting?.resume()
        waiting = nil
    }
}
