import Foundation
import Combine
import Intents
import UIKit
import MeeshySDK

// MARK: - Le contenu masqué (#11387)

extension Notification.Name {
    /// Le jeu des conversations verrouillées a changé : ce qui publie du
    /// contenu HORS de l'app (widget, cliché lu par l'extension de
    /// notification) se republie sans attendre la prochaine mise à jour de la
    /// liste.
    static let conversationContentLocksDidChange = Notification.Name("meeshy.conversationContentLocksDidChange")
    /// La session vient de se fermer ou d'être quittée : ce qu'un code avait ouvert se referme, les verrous restent.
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
    /// Le même verrou, pour le compte qu'une notification vise. `nil` : elle ne le nomme pas, et tout compte de l'appareil compte.
    func mayBeLocked(_ conversationId: String, for recipient: String?) -> Bool
}

extension ConversationLockProbing {
    func mayBeLocked(_ conversationId: String, for recipient: String?) -> Bool { mayBeLocked(conversationId) }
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

// MARK: - Le gestionnaire

/// **Les codes de chats du compte ouvert** (#20764). Chaque compte de l'appareil a son `ConversationLockSpace` ; celui que
/// lisent les écrans est toujours celui du compte ouvert, sans que rien ait à le recharger.
@MainActor
final class ConversationLockManager: ObservableObject, ConversationLockGating, ConversationLockProbing, KernelConversationProbing {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    static let shared = ConversationLockManager(
        mirror: ConversationLockMirror(
            container: FileManager.default.containerURL(
                forSecurityApplicationGroupIdentifier: UserPreferencesManager.appGroupSuiteName
            ),
            sharedDefaults: UserDefaults(suiteName: UserPreferencesManager.appGroupSuiteName)
        ),
        purgeDeliveredBanners: { conversationId in
            NotificationActionHandler.removeDeliveredBanners(forThreadOf: .conversation(id: conversationId))
            INInteraction.delete(with: conversationId, completion: nil)
            DetachedWindowOpener.refreshBackgroundSnapshots()
        }
    )

    /// Durée de vie d'une ouverture autorisée et pas encore consommée.
    static let openingPassLifetime: TimeInterval = 60

    private let device: ConversationLockDevice
    private let inheritance: SharedLockInheritance
    /// Le compte ouvert, connu avant que son profil soit lu.
    private let account: @MainActor () -> String?
    /// Où s'annonce `.conversationContentLocksDidChange`.
    private let notificationCenter: NotificationCenter
    /// Ce que les écrans observent : l'espace qu'ils lisent va changer.
    @Published private var revision = 0
    private var spaces: [String: ConversationLockSpace] = [:]
    /// Ce qui se lit quand personne n'est connecté. Refait dès qu'un compte change quelque chose.
    private var unclaimedSpace: ConversationLockSpace?
    private var cancellables = Set<AnyCancellable>()

    init(
        vault: ConversationLockVault = KeychainConversationLockVault(),
        defaults: UserDefaults = .standard,
        biometrics: BiometricUnlocking = DeviceBiometricUnlocker(),
        iterations: Int = ConversationPinCredential.defaultIterations,
        now: @escaping () -> Date = { Date() },
        mirror: ConversationLockMirror = ConversationLockMirror(container: nil, sharedDefaults: nil),
        purgeDeliveredBanners: @escaping @MainActor (String) -> Void = { _ in },
        isProtectedDataAvailable: @escaping @MainActor () -> Bool = { UIApplication.shared.isProtectedDataAvailable },
        hasKernel: @escaping @MainActor () -> Bool = { KernelEntryAvailability.known() != .absent },
        notificationCenter: NotificationCenter = .default,
        knownAccounts: @escaping @MainActor () -> Set<String>? = { DeviceAccounts.known() },
        account: @escaping @MainActor () -> String? = { AuthManager.shared.activeAccountId }
    ) {
        device = ConversationLockDevice(
            vault: vault, defaults: defaults, biometrics: biometrics, iterations: iterations, now: now, mirror: mirror,
            purgeDeliveredBanners: purgeDeliveredBanners, isProtectedDataAvailable: isProtectedDataAvailable, hasKernel: hasKernel
        )
        inheritance = SharedLockInheritance(device: device, knownAccounts: knownAccounts, account: account)
        self.notificationCenter = notificationCenter
        self.account = account
        if space.knowsLockedIds { announceContentLocks() }
        wireProtectedDataReload(notificationCenter)
        wireAuthLogoutHook()
        wireStoredAccountsHook()
        wireOpenedAccountHook()
    }

    // MARK: - L'espace de chaque compte

    private var space: ConversationLockSpace { space(of: account()) }

    private func space(of account: String?) -> ConversationLockSpace {
        if let account, let known = spaces[account] { return known }
        if account == nil, let unclaimedSpace, unclaimedSpace.knowsLockedIds { return unclaimedSpace }
        inheritance.settle()
        let opened = ConversationLockSpace(
            account: account, device: device, inheritance: inheritance,
            willChange: { [weak self] in self?.revision += 1 },
            announce: { [weak self] in self?.announceContentLocks() }
        )
        if let account { spaces[account] = opened } else { unclaimedSpace = opened }
        return opened
    }

    private func announceContentLocks() {
        unclaimedSpace = nil
        notificationCenter.post(name: .conversationContentLocksDidChange, object: nil)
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
        inheritance.settle()
        spaces.values.forEach { $0.load() }
        unclaimedSpace?.load()
    }

    /// P7-11 — pattern calqué sur `FeedbackToastManager.wireAuthLogoutHook` :
    /// à la sortie de session (`isAuthenticated` → false, valeur initiale
    /// ignorée), `sessionDidExit` referme ce qu'un code avait ouvert.
    private func wireAuthLogoutHook() {
        AuthManager.shared.$isAuthenticated
            .removeDuplicates()
            .dropFirst()
            .filter { !$0 }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.sessionDidExit() }
            .store(in: &cancellables)
    }

    /// Les comptes de l'appareil viennent d'être lus : ceux qui héritent des codes communs se comptent maintenant.
    private func wireStoredAccountsHook() {
        AuthManager.shared.$hasResolvedStoredSession
            .dropFirst()
            .filter { $0 }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.protectedDataMayBeAvailable() }
            .store(in: &cancellables)
    }

    /// Un autre compte s'ouvre : ses codes sont les siens, et rien de ce que le précédent avait ouvert ne le reste.
    private func wireOpenedAccountHook() {
        KernelBackgroundKeep.activeAccounts()
            .dropFirst()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.openedAccountDidChange() }
            .store(in: &cancellables)
    }

    private func openedAccountDidChange() {
        revision += 1
        inheritance.settle()
        sessionDidExit()
        announceContentLocks()
    }

    /// Une session vient de se fermer ou d'être quittée : la suivante ne trouve aucune ouverture déjà accordée. **Les
    /// verrous, eux, ne partent avec aucune session**, pas même la dernière que l'appareil garde (#26829) : se reconnecter
    /// par un code reçu par e-mail, téléphone en main, ne doit pas rendre les chats protégés sans leur code. Seul un code
    /// les lève. Ils attendent leur compte dans son espace (#20764).
    func sessionDidExit() {
        spaces.values.forEach { $0.closeOpenings() }
        notificationCenter.post(name: .conversationLockSessionDidExit, object: nil)
    }

    // MARK: - Le PIN principal (6 chiffres)

    /// Le PIN principal est-il posé ? Lu au trousseau au PREMIER besoin (#11558).
    var masterPinConfigured: Bool { space.masterPinConfigured }

    func hasMasterPin() -> Bool { space.hasMasterPin() }

    /// `false` : rien n'est écrit — aucun PIN maître à la création, l'ancien
    /// gardé au changement.
    @discardableResult
    func setMasterPin(_ pin: String) -> Bool { space.setMasterPin(pin) }

    func attemptMasterPin(_ pin: String) -> PinAttemptOutcome { space.attemptMasterPin(pin) }

    func verifyMasterPin(_ pin: String) -> Bool { attemptMasterPin(pin) == .granted }

    /// Le PIN maître peut-il partir ? Seulement quand la liste LUE ne tient
    /// aucun verrou : inconnue, elle ne dit pas qu'aucun code n'en dépend.
    var offersMasterPinRemoval: Bool { space.offersMasterPinRemoval }

    /// Supprime le master PIN, si `offersMasterPinRemoval`. `false` : un
    /// verrou en dépend, ou la liste ne dit pas encore qu'aucun n'en dépend.
    @discardableResult
    func removeMasterPin() -> Bool {
        guard offersMasterPinRemoval else { return false }
        forceRemoveMasterPin()
        return true
    }

    /// Supprime le master PIN sans condition, une fois qu'aucun verrou n'en
    /// dépend (`removeMasterPin`). La biométrie, autorisée par lui, part avec
    /// lui, et le code de recherche, que lui seul sait retirer une fois oublié.
    func forceRemoveMasterPin() { space.forceRemoveMasterPin() }

    // MARK: - Le code de chaque chat (4 chiffres)

    /// La liste des chats protégés du compte ouvert, telle qu'elle est en mémoire.
    var lockedConversationIds: Set<String> { space.lockedConversationIds }

    /// La conversation est-elle sous PIN ? La rangée, l'aperçu, le balayage, l'ouverture et la porte du routeur ne traitent
    /// jamais en ouverte une conversation dont le PIN existe.
    func isLocked(_ conversationId: String) -> Bool { space.isLocked(conversationId) }

    /// **La conversation PEUT-elle être sous PIN ?** (#12655) Avant que la
    /// liste des verrous soit lue (données protégées indisponibles, miroir
    /// illisible ou absent), oui, toute conversation : ce qui écrit dans une
    /// conversation depuis l'écran verrouillé se refuse (fail-closed). Une fois
    /// lue, seules les conversations de la liste.
    func mayBeLocked(_ conversationId: String) -> Bool { space.mayBeLocked(conversationId) }

    /// Une notification nomme le compte qu'elle vise : c'est lui qui a protégé le chat, ou non. Sans destinataire, il
    /// suffit qu'un compte de l'appareil le protège.
    func mayBeLocked(_ conversationId: String, for recipient: String?) -> Bool {
        space(of: recipient).mayBeLocked(conversationId)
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

    func hidesContent(of conversationId: String) -> Bool { isLocked(conversationId) }

    /// Le JEU que lisent les surfaces qui publient hors de l'app (widget) ou
    /// mettent en cache (préchargement) : la liste lue, et tant qu'elle est
    /// inconnue, les conversations dont le trousseau tient le code — même
    /// règle que `isLocked`.
    var contentLockedConversationIds: Set<String> { space.contentLockedConversationIds }

    /// Le même jeu, `nil` quand ni la liste ni le trousseau ne répondent (avant le premier déverrouillage) : ce qui écrit
    /// hors de l'app attend alors, une liste vide n'y voudrait pas dire « aucun verrou ».
    var readContentLockedIds: Set<String>? { space.readContentLockedIds }

    var contentLocks: ConversationContentLocks { space.contentLocks }

    /// `false` : rien n'est verrouillé, et un code déjà posé reste le seul valable. Personne de connecté : rien ne se pose.
    @discardableResult
    func setLock(conversationId: String, pin: String) -> Bool { space.setLock(conversationId: conversationId, pin: pin) }

    /// Un essai sur le code d'une conversation. Accordé, il vaut UNE ouverture
    /// (`admitsOpening`), dans la minute.
    func attemptLock(conversationId: String, pin: String) -> PinAttemptOutcome {
        space.attemptLock(conversationId: conversationId, pin: pin)
    }

    func verifyLock(conversationId: String, pin: String) -> Bool {
        attemptLock(conversationId: conversationId, pin: pin) == .granted
    }

    func removeLock(conversationId: String) { space.removeLock(conversationId: conversationId) }

    func removeAllLocks() { space.removeAllLocks() }

    // MARK: - Les chats rangés dans le Kernel (#26777)

    /// Les chats protégés que le compte ouvert a rangés dans le Kernel de CET appareil. La liste vit au trousseau, jamais
    /// dans le miroir du groupe d'apps, qui se lit sans code, et part avec les verrous (`removeAllLocks`). Un chat
    /// rangé garde son code : tout ce qui masque un contenu verrouillé le masque donc aussi.
    var kernelConversationIds: Set<String> { space.kernelConversationIds }

    /// Les mêmes, plus tout chat à code tant que le trousseau ne dit pas lesquels : ce qui écrit un nom hors de l'app.
    var possibleKernelConversationIds: Set<String> { contentLockedConversationIds.filter { mayBeInKernel($0) } }

    /// Les chats protégés que l'on retrouve hors du Kernel, chacun derrière son code.
    var protectedConversationIds: Set<String> { contentLockedConversationIds.subtracting(kernelConversationIds) }

    func isInKernel(_ conversationId: String) -> Bool { kernelConversationIds.contains(conversationId) }

    func opensThroughKernel(_ conversationId: String) -> Bool { isInKernel(conversationId) }

    func mayBeInKernel(_ conversationId: String) -> Bool { space.mayBeInKernel(conversationId) }

    func mayBeInKernel(_ conversationId: String, for recipient: String?) -> Bool { space(of: recipient).mayBeInKernel(conversationId) }

    /// Le geste de ranger (#26897) : le code du chat vient d'être accepté (`attemptLock`), et vaut CE rangement. `false` :
    /// il ne l'a pas été, ou il l'a été il y a trop longtemps ; rien n'a bougé.
    func moveToKernelBehindCode(_ conversationId: String) -> Bool {
        admitsOpening(conversationId) && moveToKernel(conversationId)
    }

    /// `false` : rien n'a bougé. Seul un chat déjà protégé se range.
    @discardableResult
    func moveToKernel(_ conversationId: String) -> Bool { space.moveToKernel(conversationId) }

    /// Le chat redevient un chat protégé, avec le code qu'il avait.
    @discardableResult
    func removeFromKernel(_ conversationId: String) -> Bool { space.removeFromKernel(conversationId) }

    /// Le Kernel de ce compte n'existe plus : ce qu'il rangeait serait introuvable. Ses chats redeviennent protégés.
    func releaseKernelConversations() { space.releaseKernelConversations() }

    /// Le Kernel ouvert vaut le code du chat, pour UNE ouverture.
    func admitFromKernel(_ conversationId: String) { space.admitFromKernel(conversationId) }

    /// « Déverrouiller tout » (Réglages) : le code PIN principal ne sort rien du Kernel, qui a son propre code.
    func removeLocksOutsideKernel() { space.removeLocksOutsideKernel() }

    /// Ce que « Déverrouiller tout » lève.
    var removableLockIds: Set<String> { space.removableLockIds }

    // MARK: - Le code qui montre les chats protégés (#26798)

    /// Un code est posé : lui seul, tapé dans la recherche, montre « Chats protégés ».
    var asksProtectedCode: Bool { space.protectedCode != nil }

    /// Le changer ou le retirer demande le code PIN principal : la liste laissée ouverte ne suffit pas.
    var guardsProtectedCode: Bool { asksProtectedCode && hasMasterPin() }

    func isProtectedCode(_ text: String) -> Bool {
        guard ProtectedChatsCode.isLongEnough(text), let protectedCode = space.protectedCode else { return false }
        return ProtectedChatsCode.matches(text, protectedCode)
    }

    /// `false` : rien n'est écrit, un code déjà posé reste le seul valable.
    @discardableResult
    func setProtectedCode(_ code: String) -> Bool { space.setProtectedCode(code) }

    func removeProtectedCode() { space.removeProtectedCode() }

    // MARK: - La porte (#11386)

    func admitsOpening(_ conversationId: String) -> Bool { space.admitsOpening(conversationId) }

    // MARK: - Biométrie (#11388)

    var biometricUnlockEnabled: Bool { space.biometricUnlockEnabled }

    /// Le capteur de l'appareil, s'il est utilisable. `nil` : aucun, ou aucun
    /// visage / doigt enrôlé.
    var biometricKind: BiometricKind? { device.biometrics.availableKind() }

    var offersBiometricUnlock: Bool { biometricUnlockEnabled && biometricKind != nil }

    func enableBiometricUnlock(authorizedBy masterPin: String) -> PinAttemptOutcome {
        space.enableBiometricUnlock(authorizedBy: masterPin)
    }

    func disableBiometricUnlock() { space.disableBiometricUnlock() }

    /// Un visage ou un doigt ajouté depuis l'activation (il suffit de connaître
    /// le code de l'appareil) désactive la biométrie au lieu d'ouvrir : le PIN
    /// redevient la seule porte jusqu'à une nouvelle activation.
    func unlockWithBiometrics(conversationId: String, reason: String) async -> Bool {
        await space.unlockWithBiometrics(conversationId: conversationId, reason: reason)
    }
}
