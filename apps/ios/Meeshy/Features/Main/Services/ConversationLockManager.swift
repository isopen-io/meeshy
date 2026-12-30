import Foundation
import Combine
import CommonCrypto
import CryptoKit
import Intents
import LocalAuthentication
import Security
import UIKit
import MeeshySDK

/// Où vivent les empreintes des PIN, vu comme trois fonctions : un double en
/// test (#11558). `SecretsConversationLockVault` l'adapte au coffre.
struct ConversationLockSecrets {
    let read: (String) -> String?
    let save: (String, String) -> Bool
    let delete: (String) -> Void
}

// MARK: - Le contenu masqué (#11387)

extension Notification.Name {
    /// Le jeu des conversations verrouillées a changé : ce qui publie du
    /// contenu HORS de l'app (widget, cliché lu par l'extension de
    /// notification) se republie sans attendre la prochaine mise à jour de la
    /// liste.
    static let conversationContentLocksDidChange = Notification.Name("meeshy.conversationContentLocksDidChange")
    /// La session vient de se fermer ou d'être quittée : ce qu'un code avait ouvert se referme, verrous gardés ou non.
    static let conversationLockSessionDidExit = Notification.Name("meeshy.conversationLockSessionDidExit")
}

// MARK: - La porte du routeur (#11386)

/// La SEULE question que le routeur pose au verrou avant de poser une
/// conversation à l'écran (`Router.admitConversation`).
///
/// `true` : la conversation n'est pas verrouillée, ou le PIN — ou la
/// biométrie — vient d'en autoriser UNE ouverture. Le laissez-passer se
/// consomme : la question suivante redemande le PIN.
@MainActor
protocol ConversationLockGating: AnyObject {
    func admitsOpening(_ conversationId: String) -> Bool
    /// Refusée, l'ouverture passe-t-elle par le code du Kernel plutôt que par celui de la conversation (#26777) ?
    func opensThroughKernel(_ conversationId: String) -> Bool
}

extension ConversationLockGating {
    func opensThroughKernel(_ conversationId: String) -> Bool { false }
}

// MARK: - La question des gestes de notification (#12655)

/// La SEULE question qu'un geste de notification (Répondre, Marquer comme lu,
/// Rejoindre, Ajouter le contact, Ouvrir dans Plans) pose au verrou :
/// `mayBeLocked`, fail-closed tant que la liste des verrous n'est pas lue.
/// `isLocked` n'y est pas : un geste ne peut pas lire une liste vide comme
/// « aucun verrou ».
@MainActor
protocol ConversationLockProbing: AnyObject {
    func mayBeLocked(_ conversationId: String) -> Bool
}

// MARK: - Ce qu'une liste de contenus a le droit de montrer (#26286)

/// Les verrous tels qu'une surface qui puise dans PLUSIEURS conversations les lit : une valeur, passée hors du fil
/// principal. Tant que la liste des verrous n'est pas lue, rien ne se montre, et rien ne se conclut non plus.
nonisolated struct ConversationContentLocks: Equatable, Sendable {
    let isKnown: Bool
    let ids: Set<String>

    /// Un élément dont la conversation n'est pas dite (servi avant #26286) se cache dès qu'un verrou existe.
    func hides(_ conversationId: String?) -> Bool {
        guard isKnown else { return true }
        guard let conversationId else { return !ids.isEmpty }
        return ConversationLockManager.hidesContent(of: conversationId, lockedConversationIds: ids)
    }
}

// MARK: - La sortie de session (#20761)

/// **Une sortie de session lève-t-elle les verrous ?** Le coffre est propre à l'appareil, pas au compte, et un compte
/// gardé se rouvre sans mot de passe : les effacer à chaque sortie les levait en deux touchers, sans aucun secret. Ils ne
/// partent que lorsque l'appareil ne garde plus la session d'AUCUN compte. Les ranger par compte est #20764.
nonisolated enum ConversationLockExitRule {
    static func wipesLocks(keptAccountIds: Set<String>) -> Bool {
        keptAccountIds.isEmpty
    }
}

/// **À qui est un chat rangé dans le Kernel ?** Un Kernel est celui d'un compte, et la liste survit au changement de
/// compte. Deux comptes du téléphone peuvent ranger la même conversation : chacun n'en retire que son rangement. Aucun
/// propriétaire : rangé avant cette version, par le compte qui était ouvert.
nonisolated enum KernelShelfOwnership {
    typealias Owners = [String: Set<String>]

    /// Personne n'est connecté : tout chat rangé le reste.
    static func isKept(_ owners: Set<String>, account: String?) -> Bool {
        account == nil || belongs(owners, account: account)
    }

    static func belongs(_ owners: Set<String>, account: String?) -> Bool {
        owners.isEmpty || account.map(owners.contains) ?? false
    }

    static func excluding(_ account: String?, from owners: Owners) -> Owners {
        owners.mapValues { ids in ids.filter { $0 != account } }.filter { !$0.value.isEmpty }
    }

    /// Ce compte rend le chat ; il reste rangé pour les autres.
    static func releasing(_ conversationId: String, from owners: Owners, account: String?) -> Owners {
        guard let mine = owners[conversationId], belongs(mine, account: account) else { return owners }
        let others = mine.filter { $0 != account }
        return owners.filter { $0.key != conversationId }.merging(others.isEmpty ? [:] : [conversationId: others]) { kept, _ in kept }
    }

    /// Un tableau d'identifiants : la forme d'avant les propriétaires.
    static func decode(_ stored: String) -> Owners? {
        let data = Data(stored.utf8), decoder = JSONDecoder()
        if let owners = try? decoder.decode([String: [String]].self, from: data) { return owners.mapValues { Set($0) } }
        return (try? decoder.decode([String].self, from: data)).map { ids in
            Dictionary(ids.map { ($0, []) }, uniquingKeysWith: { first, _ in first })
        }
    }

    static func encode(_ owners: Owners) -> String? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return (try? encoder.encode(owners.mapValues { $0.sorted() })).map { String(decoding: $0, as: UTF8.self) }
    }
}

// MARK: - Le gestionnaire

@MainActor
final class ConversationLockManager: ObservableObject, ConversationLockGating, ConversationLockProbing, KernelConversationProbing {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    static let shared = ConversationLockManager(
        contentLockMirror: UserDefaults(suiteName: UserPreferencesManager.appGroupSuiteName),
        contentLockMirrorFile: NSELockedConversationMirror.fileURL(
            inContainer: FileManager.default.containerURL(
                forSecurityApplicationGroupIdentifier: UserPreferencesManager.appGroupSuiteName
            )
        ),
        purgeDeliveredBanners: { conversationId in
            NotificationActionHandler.removeDeliveredBanners(forThreadOf: .conversation(id: conversationId))
            INInteraction.delete(with: conversationId, completion: nil)
            DetachedWindowOpener.refreshBackgroundSnapshots()
        }
    )

    /// Durée de vie d'une ouverture autorisée et pas encore consommée.
    static let openingPassLifetime: TimeInterval = 60

    @Published private(set) var lockedConversationIds: Set<String> = []
    private var knownMasterPin: Bool?
    private var knownBiometricUnlock: Bool?

    private let vault: ConversationLockVault
    private let defaults: UserDefaults
    private let biometrics: BiometricUnlocking
    private let iterations: Int
    private let now: () -> Date
    /// #11387 — le jeu COMPLET des conversations verrouillées, miroité dans
    /// l'App Group pour l'extension de notification (le cliché de la liste
    /// n'en couvre que les pages chargées). `nil` : aucun miroir (tests).
    /// La clé `UserDefaults` est le renfort des versions antérieures ; le
    /// FICHIER est ce que l'extension lit d'abord (#12655).
    private let contentLockMirror: UserDefaults?
    private let contentLockMirrorFile: URL?
    /// #11387 — verrouiller retire du Centre de notifications les bannières
    /// DÉJÀ délivrées de la conversation : elles montraient son contenu.
    private let purgeDeliveredBanners: @MainActor (String) -> Void
    /// #12655 — `.standard` ne se lit pas tant que les données protégées sont
    /// indisponibles (lancement en arrière-plan avant le premier déverrouillage,
    /// ou appareil verrouillé) : une liste lue alors est VIDE sans le dire.
    private let isProtectedDataAvailable: @MainActor () -> Bool
    /// La liste persistée a-t-elle été lue, données protégées disponibles ?
    /// Tant que non, rien ne la réécrit.
    private var hasLoadedLockedIds = false
    /// La liste en mémoire vient-elle d'une LECTURE (liste persistée ou
    /// miroir) ? Tant que non, toute conversation peut être sous PIN.
    private var knowsLockedIds = false
    /// L'effacement du coffre que la déconnexion a demandé n'est pas acquis
    /// (trousseau avant le premier déverrouillage, erreur du système) : il se
    /// rejoue dès que les données protégées le deviennent, et avant toute
    /// lecture ou écriture, qu'il bloque tant qu'il échoue.
    private var pendingVaultWipe = false
    /// Où s'annonce `.conversationContentLocksDidChange`.
    private let notificationCenter: NotificationCenter
    /// Les comptes que l'appareil peut rouvrir sans mot de passe.
    private let keptAccountIds: @MainActor () -> Set<String>
    /// Le compte ouvert, connu avant que son profil soit lu.
    private let account: @MainActor () -> String?
    /// Une sortie de session survenue trousseau muet : « aucun compte gardé » n'y voudrait rien dire. Écrite, elle survit à
    /// la mort de l'app.
    private var owesExitDecision = false {
        didSet { owesExitDecision ? defaults.set(true, forKey: owedExitKey) : defaults.removeObject(forKey: owedExitKey) }
    }

    private let masterPinKey = "meeshy_master_pin"
    private let lockKeyPrefix = "meeshy_lock_"
    private let throttleSuffix = ".attempts"
    private let biometricStateKey = "meeshy_lock_biometric_state"
    private let lockedIdsDefaultsKey = "meeshy.lockedConversationIds"
    private let owedExitKey = "meeshy.locks.owesExitDecision"
    private let kernelIdsKey = "meeshy_kernel_conversations"
    private let protectedCodeKey = "meeshy_protected_chats_code"
    /// Premier niveau vide : pas encore lu.
    private var knownProtectedCode: ConversationPinCredential??
    /// Une app ou un serveur sans Kernel n'y tient aucun chat : ils restent protégés par leur code.
    private let hasKernel: @MainActor () -> Bool
    /// Le chat rangé, et les comptes qui l'ont rangé.
    private var knownKernelOwners: KernelShelfOwnership.Owners?

    private var openingPasses: [String: Date] = [:]
    private var cancellables = Set<AnyCancellable>()

    init(
        vault: ConversationLockVault = KeychainConversationLockVault(),
        defaults: UserDefaults = .standard,
        biometrics: BiometricUnlocking = DeviceBiometricUnlocker(),
        iterations: Int = ConversationPinCredential.defaultIterations,
        now: @escaping () -> Date = { Date() },
        contentLockMirror: UserDefaults? = nil,
        contentLockMirrorFile: URL? = nil,
        purgeDeliveredBanners: @escaping @MainActor (String) -> Void = { _ in },
        isProtectedDataAvailable: @escaping @MainActor () -> Bool = { UIApplication.shared.isProtectedDataAvailable },
        hasKernel: @escaping @MainActor () -> Bool = { KernelEntryAvailability.known() != .absent },
        notificationCenter: NotificationCenter = .default,
        keptAccountIds: @escaping @MainActor () -> Set<String> = {
            Set(AuthManager.shared.savedAccounts.map(\.id).filter { AuthManager.shared.hasPreservedSession(for: $0) })
        },
        account: @escaping @MainActor () -> String? = { AuthManager.shared.activeAccountId }
    ) {
        self.vault = vault
        self.hasKernel = hasKernel
        self.defaults = defaults
        self.biometrics = biometrics
        self.iterations = iterations
        self.now = now
        self.contentLockMirror = contentLockMirror
        self.contentLockMirrorFile = contentLockMirrorFile
        self.purgeDeliveredBanners = purgeDeliveredBanners
        self.isProtectedDataAvailable = isProtectedDataAvailable
        self.notificationCenter = notificationCenter
        self.keptAccountIds = keptAccountIds
        self.account = account
        loadLockedIds()
        wireProtectedDataReload(notificationCenter)
        wireAuthLogoutHook()
        wireForgottenAccountHook()
        wireOpenedAccountHook()
    }

    convenience init(secrets: ConversationLockSecrets) {
        self.init(vault: SecretsConversationLockVault(secrets: secrets))
    }

    /// Le PIN maître est-il posé ? Lu au trousseau au PREMIER besoin (#11558) :
    /// le gestionnaire est construit pendant le rendu des premières lignes de
    /// la liste, et la valeur ne sert qu'au geste de verrouillage et aux Réglages.
    var masterPinConfigured: Bool {
        if let knownMasterPin { return knownMasterPin }
        let configured = read(masterPinKey) != nil
        knownMasterPin = configured
        return configured
    }

    /// La biométrie est-elle activée ? Même lecture paresseuse que le PIN maître.
    var biometricUnlockEnabled: Bool {
        if let knownBiometricUnlock { return knownBiometricUnlock }
        let enabled = read(biometricStateKey) != nil
        knownBiometricUnlock = enabled
        return enabled
    }

    private func noteMasterPin(_ configured: Bool) {
        objectWillChange.send()
        knownMasterPin = configured
    }

    private func noteBiometricUnlock(_ enabled: Bool) {
        objectWillChange.send()
        knownBiometricUnlock = enabled
    }

    /// La liste se relit dès que les données protégées le deviennent : un
    /// processus lancé en arrière-plan avant le premier déverrouillage (PushKit,
    /// VoIP) n'avait lu qu'une liste vide. Restée inconnue, elle se relit
    /// aussi à chaque retour au premier plan.
    private func wireProtectedDataReload(_ notificationCenter: NotificationCenter) {
        Publishers.Merge(
            notificationCenter.publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification),
            notificationCenter.publisher(for: UIApplication.didBecomeActiveNotification)
        )
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.protectedDataMayBeAvailable() }
            .store(in: &cancellables)
    }

    private func protectedDataMayBeAvailable() {
        settlePendingVaultWipe()
        if owesExitDecision { settleSessionExit() }
        guard !hasLoadedLockedIds else { return }
        loadLockedIds()
    }

    /// `true` quand aucun effacement n'attend plus. Il n'est acquis que
    /// réussi données protégées disponibles : avant le premier
    /// déverrouillage, un trousseau peut répondre « aucun élément » sans rien
    /// effacer.
    @discardableResult
    private func settlePendingVaultWipe() -> Bool {
        guard pendingVaultWipe else { return true }
        let wiped = vault.deleteAll()
        pendingVaultWipe = !(wiped && isProtectedDataAvailable())
        return !pendingVaultWipe
    }

    /// P7-11 — pattern calqué sur `FeedbackToastManager.wireAuthLogoutHook` :
    /// à la sortie de session (`isAuthenticated` → false, valeur initiale
    /// ignorée), `sessionDidExit` décide si les verrous partent.
    private func wireAuthLogoutHook() {
        AuthManager.shared.$isAuthenticated
            .removeDuplicates()
            .dropFirst()
            .filter { !$0 }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.sessionDidExit() }
            .store(in: &cancellables)
    }

    /// Le dernier compte gardé retiré depuis l'écran de connexion : aucune session ne se ferme alors, et le compte
    /// suivant hériterait d'un PIN maître qu'il ne connaît pas.
    private func wireForgottenAccountHook() {
        AuthManager.shared.$savedAccounts
            .map { Set($0.map(\.id)) }
            .scan((before: Set<String>(), after: Set<String>())) { (before: $0.after, after: $1) }
            .filter { !$0.before.isSubset(of: $0.after) }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                guard !AuthManager.shared.isAuthenticated else { return }
                self?.sessionDidExit()
            }
            .store(in: &cancellables)
    }

    /// Ce que le Kernel range se lit pour le compte ouvert : il change avec lui.
    private func wireOpenedAccountHook() {
        KernelBackgroundKeep.activeAccounts()
            .dropFirst()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.announceContentLocks() }
            .store(in: &cancellables)
    }

    /// Une session vient de se fermer ou d'être quittée. Gardés (`ConversationLockExitRule`), les verrous ne laissent
    /// aucune ouverture déjà accordée à la session suivante.
    func sessionDidExit() {
        openingPasses.removeAll()
        notificationCenter.post(name: .conversationLockSessionDidExit, object: nil)
        settleSessionExit()
    }

    /// L'app tuée avant que le trousseau réponde a laissé la question sans réponse : le compte suivant hériterait d'un PIN
    /// maître inconnu. Ne se repose qu'une fois les comptes gardés relus, sinon « aucun » ne voudrait rien dire.
    func settleExitOwedByAnEarlierLaunch() {
        guard defaults.bool(forKey: owedExitKey) else { return }
        settleSessionExit()
    }

    /// Trousseau muet, les comptes gardés ne se lisent pas plus que les verrous : la question attend qu'il réponde. Scellé,
    /// il peut aussi répondre « rien » au lieu de se taire.
    private func settleSessionExit() {
        let wipes = ConversationLockExitRule.wipesLocks(keptAccountIds: keptAccountIds())
        owesExitDecision = wipes && (lockedIdsInVault() == nil || !isProtectedDataAvailable())
        guard wipes, !owesExitDecision else { return }
        resetForLogout()
    }

    // MARK: - Master PIN (6 digits)

    func hasMasterPin() -> Bool {
        read(masterPinKey) != nil
    }

    /// `false` : rien n'est écrit — aucun PIN maître à la création, l'ancien
    /// gardé au changement.
    @discardableResult
    func setMasterPin(_ pin: String) -> Bool {
        guard store(pin, under: masterPinKey) else { return false }
        noteMasterPin(true)
        return true
    }

    func attemptMasterPin(_ pin: String) -> PinAttemptOutcome {
        attempt(pin, against: masterPinKey)
    }

    func verifyMasterPin(_ pin: String) -> Bool {
        attemptMasterPin(pin) == .granted
    }

    /// Le PIN maître peut-il partir ? Seulement quand la liste LUE ne tient
    /// aucun verrou : inconnue, elle ne dit pas qu'aucun code n'en dépend.
    var offersMasterPinRemoval: Bool {
        knowsLockedIds && lockedConversationIds.isEmpty
    }

    /// Supprime le master PIN, si `offersMasterPinRemoval`. `false` : un
    /// verrou en dépend, ou la liste ne dit pas encore qu'aucun n'en dépend.
    @discardableResult
    func removeMasterPin() -> Bool {
        guard offersMasterPinRemoval else { return false }
        forceRemoveMasterPin()
        return true
    }

    /// Supprime le master PIN sans condition : la déconnexion, et
    /// `removeMasterPin` une fois qu'aucun verrou n'en dépend. La biométrie,
    /// autorisée par lui, part avec lui, et le code de recherche, que lui seul
    /// sait retirer une fois oublié.
    func forceRemoveMasterPin() {
        erase(masterPinKey)
        noteMasterPin(false)
        removeProtectedCode()
        disableBiometricUnlock()
    }

    /// P7-11 — l'appareil ne garde plus aucune session : purge totale
    /// (invariant 9). Le keychain (`me.meeshy.app.conversation-locks`) survit
    /// à la déconnexion ET à la réinstallation, et n'est pas namespacé par
    /// compte : sans wipe, le master PIN et les verrous du compte A
    /// s'appliquent au compte B. Un compte seulement QUITTÉ garde ses
    /// conversations sur l'appareil, donc ses verrous
    /// (`ConversationLockExitRule`).
    ///
    /// Le coffre s'efface EN BLOC, pas seulement les codes que la liste
    /// connaît : liste inconnue, un code laissé là, la reconstruction suivante
    /// (`loadLockedIds`) en referait un verrou du compte suivant. Tant que cet
    /// effacement n'est pas acquis, il se rejoue (`settlePendingVaultWipe`).
    func resetForLogout() {
        removeAllLocks()
        forceRemoveMasterPin()
        pendingVaultWipe = true
        settlePendingVaultWipe()
    }

    // MARK: - Per-conversation PIN (4 digits)

    /// La conversation est-elle sous PIN ? La liste LUE fait foi. Tant
    /// qu'elle est inconnue (#12655), le code que le trousseau tient pour la
    /// conversation la verrouille aussi : la rangée, l'aperçu, le balayage,
    /// l'ouverture et la porte du routeur ne traitent jamais en ouverte une
    /// conversation dont le PIN existe.
    func isLocked(_ conversationId: String) -> Bool {
        lockedConversationIds.contains(conversationId)
            || (!knowsLockedIds && vault.read(lockKey(conversationId)) != nil)
    }

    /// **La conversation PEUT-elle être sous PIN ?** (#12655) Avant que la
    /// liste des verrous soit lue (données protégées indisponibles, miroir
    /// illisible ou absent), oui, toute conversation : ce qui écrit dans une
    /// conversation depuis l'écran verrouillé se refuse (fail-closed). Une fois
    /// lue, seules les conversations de la liste.
    func mayBeLocked(_ conversationId: String) -> Bool {
        !knowsLockedIds || isLocked(conversationId)
    }

    /// **LA décision « contenu masqué »** (#11387 : le verrou PIN protège le
    /// CONTENU, pas seulement l'ouverture). Sans PIN, une conversation verrouillée ne montre ni son
    /// dernier message, ni la frappe, ni le brouillon, ni vignette, ni aperçu
    /// d'appui long, et rien ne la précharge. La rangée, le chargeur d'aperçu,
    /// le widget et le cliché de l'extension de notification la consultent ;
    /// aucun ne réécrit la règle.
    ///
    /// Un PIN donné n'ouvre qu'UNE fois (`admitsOpening`) : revenu à la liste,
    /// le contenu est de nouveau masqué.
    nonisolated static func hidesContent(of conversationId: String, lockedConversationIds: Set<String>) -> Bool {
        lockedConversationIds.contains(conversationId)
    }

    func hidesContent(of conversationId: String) -> Bool {
        isLocked(conversationId)
    }

    /// Le JEU que lisent les surfaces qui publient hors de l'app (widget) ou
    /// mettent en cache (préchargement) : la liste lue, et tant qu'elle est
    /// inconnue, les conversations dont le trousseau tient le code — même
    /// règle que `isLocked`.
    var contentLockedConversationIds: Set<String> {
        readContentLockedIds ?? lockedConversationIds
    }

    /// Le même jeu, `nil` quand ni la liste ni le trousseau ne répondent (avant le premier déverrouillage) : ce qui écrit
    /// hors de l'app attend alors, une liste vide n'y voudrait pas dire « aucun verrou ».
    var readContentLockedIds: Set<String>? {
        knowsLockedIds ? lockedConversationIds : lockedIdsInVault().map { lockedConversationIds.union($0) }
    }

    var contentLocks: ConversationContentLocks {
        ConversationContentLocks(isKnown: knowsLockedIds, ids: contentLockedConversationIds)
    }

    /// La conversation n'entre dans la liste qu'une fois son code écrit : la
    /// liste reste un sous-ensemble des codes du trousseau, ce que la
    /// reconstruction suppose. `false` : rien n'est verrouillé, et un code
    /// déjà posé reste le seul valable.
    @discardableResult
    func setLock(conversationId: String, pin: String) -> Bool {
        guard store(pin, under: lockKey(conversationId)) else { return false }
        openingPasses[conversationId] = nil
        lockedConversationIds.insert(conversationId)
        saveLockedIds()
        purgeDeliveredBanners(conversationId)
        return true
    }

    /// Un essai sur le code d'une conversation. Accordé, il vaut UNE ouverture
    /// (`admitsOpening`), dans la minute.
    func attemptLock(conversationId: String, pin: String) -> PinAttemptOutcome {
        let outcome = attempt(pin, against: lockKey(conversationId))
        if outcome == .granted { openingPasses[conversationId] = now() }
        return outcome
    }

    func verifyLock(conversationId: String, pin: String) -> Bool {
        attemptLock(conversationId: conversationId, pin: pin) == .granted
    }

    /// `false` : un autre compte gardé range ce chat dans son Kernel, et l'aurait retrouvé sans aucun code. Rien n'a bougé.
    @discardableResult
    func removeLock(conversationId: String) -> Bool {
        guard !idsKeptByAnotherAccount.contains(conversationId) else { return false }
        if storedKernelOwners[conversationId] != nil { saveKernelOwners(rangedOwners.filter { $0.key != conversationId }) }
        erase(lockKey(conversationId))
        openingPasses[conversationId] = nil
        lockedConversationIds.remove(conversationId)
        saveLockedIds()
        return true
    }

    /// La liste, et les codes que le trousseau tient hors d'elle : liste
    /// inconnue, elle seule ne dit pas tout.
    func removeAllLocks() {
        lockedConversationIds.union(lockedIdsInVault() ?? []).forEach { erase(lockKey($0)) }
        openingPasses.removeAll()
        lockedConversationIds.removeAll()
        vault.delete(kernelIdsKey)
        knownKernelOwners = nil
        saveLockedIds(wipingAll: true)
    }

    // MARK: - Les chats rangés dans le Kernel (#26777)

    /// Les chats protégés que le compte ouvert a rangés dans le Kernel de CET appareil. Rangé par un autre compte, un chat
    /// est ici un chat protégé, derrière son code : ce Kernel-ci ne l'ouvrirait pas. La liste vit au trousseau, jamais dans
    /// le miroir du groupe d'apps, qui se lit sans code, et s'efface avec les verrous (`ConversationLockExitRule`). Un chat
    /// rangé garde son code : tout ce qui masque un contenu verrouillé le masque donc aussi. Lue au premier besoin.
    var kernelConversationIds: Set<String> {
        let locked = contentLockedConversationIds
        guard !locked.isEmpty else { return [] }
        let ranged = keptKernelIds.intersection(locked)
        return ranged.isEmpty || !hasKernel() ? [] : ranged
    }

    /// Les mêmes, plus tout chat à code tant que le trousseau ne dit pas lesquels : ce qui écrit un nom hors de l'app.
    var possibleKernelConversationIds: Set<String> {
        contentLockedConversationIds.filter { mayBeInKernel($0) }
    }

    /// Les chats protégés que l'on retrouve hors du Kernel, chacun derrière son code.
    var protectedConversationIds: Set<String> {
        contentLockedConversationIds.subtracting(kernelConversationIds)
    }

    func isInKernel(_ conversationId: String) -> Bool {
        kernelConversationIds.contains(conversationId)
    }

    func opensThroughKernel(_ conversationId: String) -> Bool {
        isInKernel(conversationId)
    }

    /// Un trousseau scellé ne dit pas ce que le Kernel range : un chat protégé peut alors en être (#26800).
    func mayBeInKernel(_ conversationId: String) -> Bool {
        guard mayBeLocked(conversationId) else { return false }
        let ranged = keptKernelIds
        return (knownKernelOwners == nil || !knowsLockedIds || ranged.contains(conversationId)) && hasKernel()
    }

    /// `false` : rien n'a bougé. Seul un chat déjà protégé se range.
    @discardableResult
    func moveToKernel(_ conversationId: String) -> Bool {
        guard hasKernel(), isLocked(conversationId) else { return false }
        let mine: KernelShelfOwnership.Owners = [conversationId: Set([account()].compactMap { $0 })]
        guard saveKernelOwners(rangedOwners.merging(mine) { $0.union($1) }) else { return false }
        openingPasses[conversationId] = nil
        purgeDeliveredBanners(conversationId)
        return true
    }

    /// Le chat redevient un chat protégé, avec le code qu'il avait.
    @discardableResult
    func removeFromKernel(_ conversationId: String) -> Bool {
        let owners = rangedOwners, released = KernelShelfOwnership.releasing(conversationId, from: owners, account: account())
        guard isInKernel(conversationId), released != owners else { return false }
        return saveKernelOwners(released)
    }

    /// Le Kernel de ce compte n'existe plus : ce qu'il rangeait serait introuvable. Ses chats redeviennent protégés ; ceux
    /// d'un autre compte gardé attendent leur Kernel.
    func releaseKernelConversations() {
        let owners = storedKernelOwners, mine = account()
        let others = owners.keys.reduce(owners) { KernelShelfOwnership.releasing($1, from: $0, account: mine) }
        guard others != owners else { return }
        saveKernelOwners(others)
    }

    /// Le Kernel ouvert vaut le code du chat, pour UNE ouverture.
    func admitFromKernel(_ conversationId: String) {
        guard isInKernel(conversationId) else { return }
        openingPasses[conversationId] = now()
    }

    /// « Déverrouiller tout » (Réglages) : le code PIN principal ne sort rien d'aucun Kernel, qui a son propre code.
    func removeLocksOutsideKernel() {
        let removable = removableLockIds
        guard removable != contentLockedConversationIds else { return removeAllLocks() }
        removable.forEach { removeLock(conversationId: $0) }
    }

    /// Ce que « Déverrouiller tout » lève : ni les chats de ce Kernel, ni ceux qu'un autre compte range dans le sien, que
    /// le serveur du compte ouvert connaisse le Kernel ou non.
    var removableLockIds: Set<String> {
        contentLockedConversationIds.subtracting(kernelConversationIds).subtracting(idsKeptByAnotherAccount)
    }

    /// Seul un compte que l'appareil rouvre sans mot de passe retient un code, comme à la sortie de session : retiré de
    /// l'appareil, il le bloquerait pour toujours.
    private var idsKeptByAnotherAccount: Set<String> {
        let others = KernelShelfOwnership.excluding(account(), from: storedKernelOwners)
        guard !others.isEmpty else { return [] }
        let reopenable = keptAccountIds()
        return Set(others.filter { !$0.value.isDisjoint(with: reopenable) }.keys)
    }

    /// Un chat rangé avant les propriétaires revient au premier compte ouvert depuis : l'ancienne version vidait la liste à
    /// chaque sortie, c'est donc lui qui l'a rangé. Rien ne change pour lui, rien ne s'annonce.
    private var storedKernelOwners: KernelShelfOwnership.Owners {
        let owners = knownKernelOwners ?? readKernelOwners()
        guard let mine = account(), owners.values.contains(where: \.isEmpty) else { return owners }
        let adopted = owners.mapValues { $0.isEmpty ? [mine] : $0 }
        if let stored = KernelShelfOwnership.encode(adopted), write(stored, for: kernelIdsKey) { knownKernelOwners = adopted }
        return adopted
    }

    /// Le trousseau scellé répond « rien » sans le savoir : cette lecture-là ne se retient pas.
    private func readKernelOwners() -> KernelShelfOwnership.Owners {
        let stored = read(kernelIdsKey).flatMap(KernelShelfOwnership.decode)
        if stored != nil || isProtectedDataAvailable() { knownKernelOwners = stored ?? [:] }
        return stored ?? [:]
    }

    private var keptKernelIds: Set<String> {
        let mine = account()
        return Set(storedKernelOwners.filter { KernelShelfOwnership.isKept($0.value, account: mine) }.keys)
    }

    /// Ce que tous les comptes ont rangé, moins ce qui n'a plus de code.
    private var rangedOwners: KernelShelfOwnership.Owners {
        let locked = contentLockedConversationIds
        return storedKernelOwners.filter { locked.contains($0.key) }
    }

    @discardableResult
    private func saveKernelOwners(_ owners: KernelShelfOwnership.Owners) -> Bool {
        guard let stored = KernelShelfOwnership.encode(owners), write(stored, for: kernelIdsKey) else { return false }
        objectWillChange.send()
        knownKernelOwners = owners
        announceContentLocks()
        return true
    }

    // MARK: - Le code qui montre les chats protégés (#26798)

    /// Un code est posé : lui seul, tapé dans la recherche, montre « Chats protégés ».
    var asksProtectedCode: Bool { protectedCode != nil }

    /// Le changer ou le retirer demande le code PIN principal : la liste laissée ouverte ne suffit pas.
    var guardsProtectedCode: Bool { asksProtectedCode && hasMasterPin() }

    func isProtectedCode(_ text: String) -> Bool {
        guard ProtectedChatsCode.isLongEnough(text), let protectedCode else { return false }
        return ProtectedChatsCode.matches(text, protectedCode)
    }

    /// `false` : rien n'est écrit, un code déjà posé reste le seul valable.
    @discardableResult
    func setProtectedCode(_ code: String) -> Bool {
        guard let credential = ProtectedChatsCode.credential(for: code), write(credential.encoded, for: protectedCodeKey) else { return false }
        objectWillChange.send()
        knownProtectedCode = .some(credential)
        announceContentLocks()
        return true
    }

    func removeProtectedCode() {
        erase(protectedCodeKey)
        objectWillChange.send()
        knownProtectedCode = .some(nil)
    }

    /// Lu au premier besoin, puis à chaque frappe de la recherche. Le trousseau scellé répond « rien » sans le savoir : cette
    /// lecture-là ne se retient pas.
    private var protectedCode: ConversationPinCredential? {
        if let knownProtectedCode { return knownProtectedCode }
        let stored = read(protectedCodeKey).flatMap(ConversationPinCredential.decode)
        if stored != nil || isProtectedDataAvailable() { knownProtectedCode = .some(stored) }
        return stored
    }

    // MARK: - La porte (#11386)

    func admitsOpening(_ conversationId: String) -> Bool {
        guard isLocked(conversationId) else { return true }
        guard let grantedAt = openingPasses.removeValue(forKey: conversationId) else { return false }
        let age = now().timeIntervalSince(grantedAt)
        return age >= 0 && age < Self.openingPassLifetime
    }

    // MARK: - Biométrie (#11388)

    /// Le capteur de l'appareil, s'il est utilisable. `nil` : aucun, ou aucun
    /// visage / doigt enrôlé.
    var biometricKind: BiometricKind? {
        biometrics.availableKind()
    }

    var offersBiometricUnlock: Bool {
        biometricUnlockEnabled && biometrics.availableKind() != nil
    }

    /// L'activer exige le master PIN : un téléphone laissé déverrouillé ne
    /// suffit pas à remplacer les codes par un visage. L'état d'enrôlement est
    /// noté au même instant.
    func enableBiometricUnlock(authorizedBy masterPin: String) -> PinAttemptOutcome {
        let outcome = attemptMasterPin(masterPin)
        guard outcome == .granted, let enrollment = biometrics.enrollmentState() else { return outcome }
        noteBiometricUnlock(write(enrollment.base64EncodedString(), for: biometricStateKey))
        return outcome
    }

    func disableBiometricUnlock() {
        vault.delete(biometricStateKey)
        noteBiometricUnlock(false)
    }

    /// Un visage ou un doigt ajouté depuis l'activation (il suffit de connaître
    /// le code de l'appareil) désactive la biométrie au lieu d'ouvrir : le PIN
    /// redevient la seule porte jusqu'à une nouvelle activation.
    func unlockWithBiometrics(conversationId: String, reason: String) async -> Bool {
        guard isLocked(conversationId), let enrolled = read(biometricStateKey) else { return false }
        guard biometrics.enrollmentState()?.base64EncodedString() == enrolled else {
            disableBiometricUnlock()
            return false
        }
        guard await biometrics.authenticate(reason: reason) else { return false }
        openingPasses[conversationId] = now()
        return true
    }

    // MARK: - Private helpers

    private func lockKey(_ conversationId: String) -> String {
        lockKeyPrefix + conversationId
    }

    private func throttleKey(_ key: String) -> String {
        key + throttleSuffix
    }

    /// Les conversations dont le coffre tient un code — ni le compte
    /// biométrique, ni les compteurs d'échecs ; `nil` quand il ne s'énumère pas.
    private func lockedIdsInVault() -> Set<String>? {
        vault.accounts().map { accounts -> Set<String> in
            Set(accounts.compactMap { (account: String) -> String? in
                guard account.hasPrefix(lockKeyPrefix), account != biometricStateKey,
                      !account.hasSuffix(throttleSuffix) else { return nil }
                let conversationId = String(account.dropFirst(lockKeyPrefix.count))
                return conversationId.isEmpty ? nil : conversationId
            })
        }
    }

    private func attempt(_ pin: String, against key: String) -> PinAttemptOutcome {
        guard let stored = read(key), let credential = ConversationPinCredential.decode(stored) else {
            return .rejected(retryIn: 0)
        }
        let moment = now()
        let recorded = throttle(for: key)
        let current = recorded.anchored(at: moment)
        if current != recorded { saveThrottle(current, for: key) }
        let wait = current.retryDelay(at: moment)
        guard wait <= 0 else { return .throttled(retryIn: wait) }
        guard credential.matches(pin) else {
            let failed = current.recordingFailure(at: moment)
            saveThrottle(failed, for: key)
            return .rejected(retryIn: failed.retryDelay(at: moment))
        }
        vault.delete(throttleKey(key))
        if credential.needsUpgrade(toIterations: iterations) { store(pin, under: key) }
        return .granted
    }

    @discardableResult
    private func store(_ pin: String, under key: String) -> Bool {
        guard let credential = ConversationPinCredential.derive(pin: pin, iterations: iterations),
              write(credential.encoded, for: key) else { return false }
        vault.delete(throttleKey(key))
        return true
    }

    /// Toute lecture, et toute écriture, passe après l'effacement que la
    /// déconnexion a laissé en attente, et n'a pas lieu tant qu'il échoue : un
    /// code du compte sortant ne s'accepte plus, et rejoué après une écriture,
    /// l'effacement emporterait le code qu'elle vient de poser.
    private func read(_ key: String) -> String? {
        guard settlePendingVaultWipe() else { return nil }
        return vault.read(key)
    }

    @discardableResult
    private func write(_ value: String, for key: String) -> Bool {
        guard settlePendingVaultWipe() else { return false }
        return vault.write(value, for: key)
    }

    private func erase(_ key: String) {
        vault.delete(key)
        vault.delete(throttleKey(key))
    }

    private func throttle(for key: String) -> ConversationPinThrottle {
        guard let raw = read(throttleKey(key)),
              let recorded = try? JSONDecoder().decode(ConversationPinThrottle.self, from: Data(raw.utf8)) else {
            return ConversationPinThrottle()
        }
        return recorded
    }

    private func saveThrottle(_ throttle: ConversationPinThrottle, for key: String) {
        guard let data = try? JSONEncoder().encode(throttle) else { return }
        write(String(decoding: data, as: UTF8.self), for: throttleKey(key))
    }

    // MARK: - Persistence

    /// Une liste qui n'a pas été LUE (données protégées indisponibles) ne se
    /// réécrit pas : elle effacerait les verrous qu'elle ignore. La
    /// déconnexion, qui lève tous les verrous, est une intention, pas une
    /// lecture : elle s'écrit toujours.
    private func saveLockedIds(wipingAll: Bool = false) {
        defer { announceContentLocks() }
        guard hasLoadedLockedIds || wipingAll else { return }
        hasLoadedLockedIds = true
        knowsLockedIds = true
        defaults.set(Array(lockedConversationIds), forKey: lockedIdsDefaultsKey)
        mirrorLockedIds()
    }

    /// Le miroir se réécrit aussi au lancement : un verrou posé avant que le
    /// miroir existe (mise à jour de l'app) rejoint l'extension sans attendre
    /// le prochain changement. Données protégées indisponibles : ni lecture
    /// de `.standard`, ni écriture du miroir — la liste en mémoire reprend le
    /// miroir s'il se lit, sans rien persister.
    ///
    /// Une liste écrite l'est toujours, vide comprise : une clé ABSENTE de
    /// `.standard` ne dit donc pas « aucun verrou » mais « jamais écrite » ou
    /// « illisible » (`CFPreferences` sert encore le domaine vide d'avant le
    /// premier déverrouillage). Le miroir fait alors foi et ne se réécrit pas.
    ///
    /// Sans miroir non plus (mise à jour depuis une version qui ne l'écrivait
    /// pas, ou première installation), le TROUSSEAU tranche : `setLock` y écrit
    /// le code avant que la conversation entre dans la liste, donc ses comptes
    /// `meeshy_lock_*` reconstruisent la liste — vide seulement s'il n'en tient
    /// aucun. Un trousseau qui ne s'énumère pas laisse la liste inconnue, sans
    /// rien écrire ; le retour au premier plan la relit.
    private func loadLockedIds() {
        let mirrored = mirroredLockedIds()
        guard isProtectedDataAvailable() else {
            if let mirrored { adopt(mirrored, persisting: false) }
            return
        }
        if let stored = defaults.stringArray(forKey: lockedIdsDefaultsKey) {
            adopt(Set(stored), persisting: true)
            mirrorLockedIds()
            return
        }
        if let mirrored {
            adopt(mirrored, persisting: true)
            return
        }
        guard NSELockedConversationMirror.readFile(at: contentLockMirrorFile) == .absent,
              let inVault = lockedIdsInVault() else { return }
        adopt(inVault, persisting: true)
        mirrorLockedIds()
    }

    /// Une liste LUE : la mémoire la connaît ; `persisting` dit si elle a
    /// aussi le droit d'être réécrite. Devenue connue, ou changée, elle
    /// s'annonce : le widget masquait jusque-là un autre jeu.
    private func adopt(_ ids: Set<String>, persisting: Bool) {
        let changes = !knowsLockedIds || ids != lockedConversationIds
        lockedConversationIds = ids
        knowsLockedIds = true
        if persisting { hasLoadedLockedIds = true }
        if changes { announceContentLocks() }
    }

    private func announceContentLocks() {
        notificationCenter.post(name: .conversationContentLocksDidChange, object: nil)
    }

    /// Ce que le miroir DIT des verrous — le fichier, et la clé de renfort qui
    /// ne peut qu'en ajouter ; `nil` quand ni l'un ni l'autre ne se lit.
    private func mirroredLockedIds() -> Set<String>? {
        let legacy = contentLockMirror?.stringArray(forKey: NSELockedConversationMirror.legacyDefaultsKey)
        guard case .ids(let fromFile) = NSELockedConversationMirror.readFile(at: contentLockMirrorFile) else {
            return legacy.map(Set.init)
        }
        return Set(fromFile).union(legacy ?? [])
    }

    private func mirrorLockedIds() {
        NSELockedConversationMirror.mirror(
            lockedConversationIds, toFile: contentLockMirrorFile, defaults: contentLockMirror
        )
    }
}
