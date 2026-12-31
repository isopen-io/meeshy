import Foundation
import MeeshySDK
import UIKit

/// Ce que tous les comptes de l'appareil utilisent sans rien y partager : le coffre, les préférences, le miroir de
/// l'extension de notification.
@MainActor
struct ConversationLockDevice {
    let vault: ConversationLockVault
    let defaults: UserDefaults
    let biometrics: BiometricUnlocking
    let iterations: Int
    let now: () -> Date
    let mirror: ConversationLockMirror
    /// #11387 — verrouiller retire du Centre de notifications les bannières
    /// DÉJÀ délivrées de la conversation : elles montraient son contenu.
    let purgeDeliveredBanners: @MainActor (String) -> Void
    /// #12655 — `.standard` ne se lit pas tant que les données protégées sont
    /// indisponibles (lancement en arrière-plan avant le premier déverrouillage,
    /// ou appareil verrouillé) : une liste lue alors est VIDE sans le dire.
    let isProtectedDataAvailable: @MainActor () -> Bool
    /// Une app ou un serveur sans Kernel n'y tient aucun chat : ils restent protégés par leur code.
    let hasKernel: @MainActor () -> Bool

    nonisolated static func lockedIdsKey(_ account: String) -> String { "meeshy.lockedConversationIds.\(account)" }
}

/// #11387 — le jeu COMPLET des conversations verrouillées d'un compte, déposé dans l'App Group pour l'extension de
/// notification : un fichier par compte. Le fichier et la clé communs datent d'avant (#20764).
struct ConversationLockMirror {
    let container: URL?
    let sharedDefaults: UserDefaults?

    func read(_ account: String) -> NSELockMirrorRead {
        NSELockedConversationMirror.readFile(at: NSELockedConversationMirror.fileURL(inContainer: container, account: account))
    }

    /// `false` : le fichier n'a pas pu s'écrire. Sans App Group, il n'y a ni fichier ni extension pour le lire.
    @discardableResult
    func write(_ ids: Set<String>, for account: String) -> Bool {
        guard container != nil else { return true }
        return NSELockedConversationMirror.mirror(ids, toFile: NSELockedConversationMirror.fileURL(inContainer: container, account: account))
    }

    /// Le fichier commun, et sa clé de renfort qui ne peut qu'en ajouter ; `nil` quand ni l'un ni l'autre ne se lit.
    func sharedIds() -> Set<String>? {
        let key = sharedDefaults?.stringArray(forKey: NSELockedConversationMirror.legacyDefaultsKey)
        guard case .ids(let file) = NSELockedConversationMirror.readFile(at: NSELockedConversationMirror.sharedFileURL(inContainer: container)) else {
            return key.map(Set.init)
        }
        return Set(file).union(key ?? [])
    }

    func removeShared() {
        sharedDefaults?.removeObject(forKey: NSELockedConversationMirror.legacyDefaultsKey)
        guard let file = NSELockedConversationMirror.sharedFileURL(inContainer: container) else { return }
        try? FileManager.default.removeItem(at: file)
    }
}

/// Les comptes passés par cet appareil : listés, ouvert, ou retirés depuis de la liste. Ces derniers voyaient les mêmes
/// codes ; ce que l'app garde encore à leur nom les désigne, et ils retrouvent leurs verrous en revenant.
@MainActor
enum DeviceAccounts {
    /// Écrits au nom d'un compte dès sa première session, et laissés par la déconnexion comme par le retrait.
    private static let tracePrefixes = [SessionManager.namespaceMigrationKeyPrefix, UserDefaultsOnboardingSettledStore.keyPrefix]

    /// `nil` : le trousseau ne dit pas quels comptes l'appareil garde. Une liste muette ne vaut pas une liste vide.
    static func known(
        kept: @MainActor () -> Set<String>? = { StoredSessions.accountIds() }, defaults: UserDefaults = .standard
    ) -> Set<String>? {
        kept().map { $0.union(ConversationPreferencesWatermarkStore.accounts(in: defaults)).union(traces(in: defaults)) }
    }

    private static func traces(in defaults: UserDefaults) -> Set<String> {
        let keys = defaults.dictionaryRepresentation().keys
        return Set(tracePrefixes.flatMap { prefix in
            keys.filter { $0.hasPrefix(prefix) && $0.count > prefix.count }.map { String($0.dropFirst(prefix.count)) }
        })
    }
}

/// **Qui hérite des codes communs, compté une fois** (#20764) : les comptes de l'appareil au moment de la mise à jour. Un
/// compte ouvert ensuite pour la première fois n'en est pas, même si la passation n'est pas finie.
@MainActor
struct SharedLockHeirs {
    nonisolated static let key = "meeshy.conversationLocks.heirs"

    let accounts: Set<String>
    /// À qui revient un chat rangé sans propriétaire.
    let unownedShelf: String?

    static func counted(in defaults: UserDefaults) -> SharedLockHeirs? {
        guard let stored = defaults.dictionary(forKey: key), let accounts = stored["accounts"] as? [String] else { return nil }
        return SharedLockHeirs(accounts: Set(accounts), unownedShelf: stored["unownedShelf"] as? String)
    }

    /// `nil` : les comptes de l'appareil ne se lisent pas encore, rien ne se retient.
    static func count(_ known: Set<String>?, opened: String?, in defaults: UserDefaults) -> SharedLockHeirs? {
        if let counted = counted(in: defaults) { return counted }
        guard let known else { return nil }
        let heirs = SharedLockHeirs(accounts: known, unownedShelf: opened ?? (known.count == 1 ? known.first : nil))
        var stored: [String: Any] = ["accounts": known.sorted()]
        stored["unownedShelf"] = heirs.unownedShelf
        defaults.set(stored, forKey: key)
        return heirs
    }

    /// Au lancement, avant toute connexion possible : un lien reçu app fermée peut ouvrir un compte neuf avant même que
    /// la session du trousseau soit reprise. Le premier passage déverrouillé compte ; les suivants ne font rien.
    static func countAtLaunch(
        defaults: UserDefaults = .standard,
        isProtectedDataAvailable: @MainActor () -> Bool = { UIApplication.shared.isProtectedDataAvailable },
        known: @MainActor () -> Set<String>? = { DeviceAccounts.known() },
        opened: @MainActor () -> String? = { AuthManager.shared.activeAccountId }
    ) {
        guard isProtectedDataAvailable(), !defaults.bool(forKey: SharedLockInheritance.settledKey), counted(in: defaults) == nil else { return }
        _ = count(known(), opened: opened(), in: defaults)
    }
}

/// À qui était un chat rangé dans le Kernel, quand la liste était commune aux comptes : `{ chat: [comptes] }`, ou, plus
/// ancien encore, un tableau de chats sans propriétaire. Un compte range désormais ses chats dans un tableau à lui.
nonisolated enum KernelShelfFormat {
    typealias Owners = [String: Set<String>]

    static func decode(_ stored: String) -> Owners? {
        let data = Data(stored.utf8), decoder = JSONDecoder()
        if let owners = try? decoder.decode([String: [String]].self, from: data) { return owners.mapValues { Set($0) } }
        return (try? decoder.decode([String].self, from: data)).map { ids in
            Dictionary(ids.map { ($0, []) }, uniquingKeysWith: { first, _ in first })
        }
    }

    static func ids(in owners: Owners, of account: String) -> Set<String> {
        Set(owners.filter { $0.value.isEmpty || $0.value.contains(account) }.keys)
    }

    static func encode(_ ids: Set<String>) -> String? {
        (try? JSONEncoder().encode(ids.sorted())).map { String(decoding: $0, as: UTF8.self) }
    }
}

/// **Les codes communs d'avant reviennent à chaque compte de l'appareil** (#20764).
///
/// Jusqu'ici, un seul PIN principal, un seul jeu de codes et une seule liste servaient à tous les comptes. Rien ne disait
/// qui les avait posés : chacun en reçoit donc une copie, soit exactement ce qu'il avait déjà devant lui, puis la change
/// sans toucher aux autres. Un chat rangé dans le Kernel ne va qu'au compte qui l'a rangé.
///
/// Seuls les comptes déjà là héritent (`SharedLockHeirs`).
///
/// Aucun verrou ne tombe en route. Une copie complète se marque dans le coffre ; les codes communs ne s'effacent qu'une
/// fois tous les comptes servis ; interrompue, refusée ou faite sur un coffre qui ne répond pas, la passation se reprend,
/// et le compte lit encore les codes communs d'ici là.
@MainActor
final class SharedLockInheritance {
    nonisolated deinit {}

    nonisolated static let sharedIdsKey = "meeshy.lockedConversationIds"
    nonisolated static let settledKey = "meeshy.conversationLocks.perAccount"

    private let device: ConversationLockDevice
    /// Les comptes passés par l'appareil, déconnectés compris ; `nil` tant qu'ils ne sont pas lus.
    private let knownAccounts: @MainActor () -> Set<String>?
    private let account: @MainActor () -> String?
    private var knownSettled = false
    private var knownHeirs: SharedLockHeirs?

    init(device: ConversationLockDevice, knownAccounts: @escaping @MainActor () -> Set<String>?, account: @escaping @MainActor () -> String?) {
        self.device = device
        self.knownAccounts = knownAccounts
        self.account = account
    }

    private struct Estate {
        let keys: [String]
        let lockedIds: Set<String>
        let kernel: KernelShelfFormat.Owners
        let unownedHeir: String?
    }

    /// Plus aucun code commun sur l'appareil. Lu aux préférences : le trousseau ne se relit pas à chaque lancement.
    var isSettled: Bool {
        if !knownSettled { knownSettled = device.defaults.bool(forKey: Self.settledKey) }
        return knownSettled
    }

    /// La passation peut-elle encore écrire chez ce compte ? Pas encore comptés, chacun est peut-être un héritier.
    func mayStillServe(_ account: String) -> Bool { !isSettled && countedHeirs()?.accounts.contains(account) ?? true }

    /// Ce compte lit-il encore les codes communs, faute d'avoir reçu les siens ? Tant que les héritiers ne sont pas comptés,
    /// oui : mieux vaut un verrou de trop.
    func isAwaited(by account: String) -> Bool {
        guard mayStillServe(account) else { return false }
        return device.vault.read(ConversationLockKey.scoped(ConversationLockKey.ownSpace, to: account)) == nil
    }

    /// La liste commune : les préférences, sinon le miroir ; `nil` quand aucun ne se lit.
    func sharedIds() -> Set<String>? {
        let listed = device.isProtectedDataAvailable() ? device.defaults.stringArray(forKey: Self.sharedIdsKey) : nil
        return listed.map(Set.init) ?? device.mirror.sharedIds()
    }

    private func countedHeirs() -> SharedLockHeirs? {
        if knownHeirs == nil, device.isProtectedDataAvailable() { knownHeirs = SharedLockHeirs.counted(in: device.defaults) }
        return knownHeirs
    }

    /// Sans effet une fois faite. Rien ne se conclut d'un coffre qui ne répond pas, ni de comptes pas encore lus : servir un
    /// seul compte priverait les autres de leurs codes. Des codes sans aucun héritier restent où ils sont, à personne.
    func settle() {
        guard !isSettled, device.isProtectedDataAvailable() else { return }
        let heirs = countedHeirs() ?? SharedLockHeirs.count(knownAccounts(), opened: account(), in: device.defaults)
        knownHeirs = heirs
        guard let keys = device.vault.accounts() else { return }
        let shared = keys.filter { ConversationLockKey.account(of: $0) == nil }
        let listed = sharedIds()
        guard !shared.isEmpty || listed != nil else { return clear(keys) }
        guard let heirs, let kernel = sharedKernel(among: shared) else { return }
        let estate = Estate(
            keys: shared.filter { $0 != ConversationLockKey.kernelIds },
            lockedIds: listed ?? Set(shared.compactMap(ConversationLockKey.lockedConversation)),
            kernel: kernel, unownedHeir: heirs.unownedShelf
        )
        let served = heirs.accounts.union(kernel.values.flatMap { $0 })
        guard !served.isEmpty, served.filter({ !hand(estate, to: $0, allKeys: keys) }).isEmpty else { return }
        clear(keys)
    }

    /// `nil` : la liste existe et ne se lit pas. Une liste abîmée ne range rien, ses chats restent protégés.
    private func sharedKernel(among shared: [String]) -> KernelShelfFormat.Owners? {
        guard shared.contains(ConversationLockKey.kernelIds) else { return [:] }
        return device.vault.read(ConversationLockKey.kernelIds).map { KernelShelfFormat.decode($0) ?? [:] }
    }

    /// `false` : quelque chose n'a pas pu se lire ou s'écrire, la copie n'est pas marquée. Ce que le compte a déjà changé
    /// ou effacé chez lui n'est jamais écrasé.
    private func hand(_ estate: Estate, to heir: String, allKeys: [String]) -> Bool {
        let own = AccountLockVault(device: device.vault, account: heir, readsSharedCodes: { false })
        guard own.read(ConversationLockKey.ownSpace) == nil else { return true }
        let mine = allKeys.filter { ConversationLockKey.account(of: $0) == heir }.map(ConversationLockKey.name(of:))
        for key in estate.keys where !own.decides(key) {
            guard let value = device.vault.read(key), own.write(value, for: key) else { return false }
        }
        let lockedIds = estate.lockedIds.union(mine.compactMap(ConversationLockKey.lockedConversation))
            .filter { !own.hasErased(ConversationLockKey.lock($0)) }
        let ranged = Set(estate.kernel.filter { $0.value.isEmpty ? heir == estate.unownedHeir : $0.value.contains(heir) }.keys)
            .intersection(lockedIds)
        if !ranged.isEmpty, !own.decides(ConversationLockKey.kernelIds) {
            guard let stored = KernelShelfFormat.encode(ranged), own.write(stored, for: ConversationLockKey.kernelIds) else { return false }
        }
        device.defaults.set(lockedIds.sorted(), forKey: ConversationLockDevice.lockedIdsKey(heir))
        guard device.mirror.write(lockedIds, for: heir) else { return false }
        return own.write("1", for: ConversationLockKey.ownSpace)
    }

    /// Les codes communs, et les valeurs vides que des comptes ont laissées en attendant.
    private func clear(_ keys: [String]) {
        device.defaults.removeObject(forKey: Self.sharedIdsKey)
        device.mirror.removeShared()
        keys.filter { ConversationLockKey.account(of: $0) == nil || device.vault.read($0) == "" }.forEach { device.vault.delete($0) }
        guard device.vault.accounts()?.allSatisfy({ ConversationLockKey.account(of: $0) != nil }) == true else { return }
        device.defaults.set(true, forKey: Self.settledKey)
        device.defaults.removeObject(forKey: SharedLockHeirs.key)
        knownSettled = true
    }
}
