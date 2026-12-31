import Foundation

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

    func write(_ ids: Set<String>, for account: String) {
        NSELockedConversationMirror.mirror(ids, toFile: NSELockedConversationMirror.fileURL(inContainer: container, account: account))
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
/// Aucun verrou ne tombe en route. Une copie complète se marque dans le coffre ; les codes communs ne s'effacent qu'une
/// fois tous les comptes servis ; interrompue, refusée ou faite sur un coffre qui ne répond pas, la passation se reprend,
/// et le compte lit encore les codes communs d'ici là.
@MainActor
final class SharedLockInheritance {
    nonisolated deinit {}

    nonisolated static let sharedIdsKey = "meeshy.lockedConversationIds"
    nonisolated static let settledKey = "meeshy.conversationLocks.perAccount"

    private let device: ConversationLockDevice
    /// Les comptes de l'appareil, déconnectés compris.
    private let knownAccounts: @MainActor () -> Set<String>
    private let account: @MainActor () -> String?
    private var knownSettled = false

    init(device: ConversationLockDevice, knownAccounts: @escaping @MainActor () -> Set<String>, account: @escaping @MainActor () -> String?) {
        self.device = device
        self.knownAccounts = knownAccounts
        self.account = account
    }

    private struct Estate {
        let keys: [String]
        let lockedIds: Set<String>
        let kernel: KernelShelfFormat.Owners
        /// À qui revient un chat rangé sans propriétaire.
        let unownedHeir: String?
    }

    /// Plus aucun code commun sur l'appareil. Lu aux préférences : le trousseau ne se relit pas à chaque lancement.
    var isSettled: Bool {
        if !knownSettled { knownSettled = device.defaults.bool(forKey: Self.settledKey) }
        return knownSettled
    }

    func isAwaited(by account: String) -> Bool {
        !isSettled && device.vault.read(ConversationLockKey.scoped(ConversationLockKey.ownSpace, to: account)) == nil
    }

    /// La liste commune : les préférences, sinon le miroir ; `nil` quand aucun ne se lit.
    func sharedIds() -> Set<String>? {
        let listed = device.isProtectedDataAvailable() ? device.defaults.stringArray(forKey: Self.sharedIdsKey) : nil
        return listed.map(Set.init) ?? device.mirror.sharedIds()
    }

    /// Sans effet une fois faite. Rien ne se conclut d'un coffre qui ne répond pas, ni d'une liste de comptes vide ou qui
    /// ignore le compte ouvert : elle n'est pas encore lue, et servir un seul compte priverait les autres de leurs codes.
    func settle() {
        guard !isSettled, device.isProtectedDataAvailable(), let keys = device.vault.accounts() else { return }
        let shared = keys.filter { ConversationLockKey.account(of: $0) == nil }
        let listed = sharedIds()
        guard !shared.isEmpty || listed != nil else { return clear(shared) }
        let known = knownAccounts(), opened = account()
        guard !known.isEmpty, opened.map(known.contains) ?? true, let kernel = sharedKernel(among: shared) else { return }
        let estate = Estate(
            keys: shared.filter { $0 != ConversationLockKey.kernelIds },
            lockedIds: listed ?? Set(shared.compactMap(ConversationLockKey.lockedConversation)),
            kernel: kernel, unownedHeir: opened ?? (known.count == 1 ? known.first : nil)
        )
        let heirs = known.union(kernel.values.flatMap { $0 })
        guard heirs.filter({ !hand(estate, to: $0, allKeys: keys) }).isEmpty else { return }
        clear(shared)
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
        device.mirror.write(lockedIds, for: heir)
        guard own.write("1", for: ConversationLockKey.ownSpace) else { return false }
        mine.filter { own.hasErased($0) }.forEach { own.delete($0) }
        return true
    }

    private func clear(_ shared: [String]) {
        device.defaults.removeObject(forKey: Self.sharedIdsKey)
        device.mirror.removeShared()
        shared.forEach { device.vault.delete($0) }
        guard device.vault.accounts()?.allSatisfy({ ConversationLockKey.account(of: $0) != nil }) == true else { return }
        device.defaults.set(true, forKey: Self.settledKey)
        knownSettled = true
    }
}
