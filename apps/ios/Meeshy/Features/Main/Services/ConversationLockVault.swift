import Foundation
import Security

// MARK: - Le coffre

/// Où vivent les codes, leurs compteurs d'échecs et l'état d'enrôlement
/// biométrique. En production, le trousseau, propre à l'appareil.
@MainActor
protocol ConversationLockVault {
    func read(_ key: String) -> String?
    @discardableResult
    func write(_ value: String, for key: String) -> Bool
    func delete(_ key: String)
    /// Les noms que le coffre tient ; `nil` quand il ne se laisse pas
    /// énumérer (trousseau avant le premier déverrouillage) : « aucun nom »
    /// et « illisible » ne se confondent pas.
    func accounts() -> [String]?
}

/// Les noms sous lesquels les codes se rangent. Chaque compte a les siens : `<compte>/<nom>` (#20764). Un nom sans compte
/// vient d'avant, quand tous les comptes de l'appareil partageaient les mêmes codes.
nonisolated enum ConversationLockKey {
    static let masterPin = "meeshy_master_pin"
    static let lockPrefix = "meeshy_lock_"
    static let throttleSuffix = ".attempts"
    static let biometricState = "meeshy_lock_biometric_state"
    static let kernelIds = "meeshy_kernel_conversations"
    static let protectedCode = "meeshy_protected_chats_code"
    /// Ce compte a reçu tout ce qui lui revenait des codes communs.
    static let ownSpace = "meeshy_own_space"

    static func scoped(_ name: String, to account: String) -> String { "\(account)/\(name)" }

    /// `nil` : un nom d'avant, qui n'est à aucun compte.
    static func account(of key: String) -> String? {
        key.firstIndex(of: "/").map { String(key[..<$0]) }
    }

    static func name(of key: String) -> String {
        key.firstIndex(of: "/").map { String(key[key.index(after: $0)...]) } ?? key
    }

    /// Ni un compteur d'essais, ni l'état biométrique, ni la liste du Kernel ne sont des codes.
    static func isCode(_ key: String) -> Bool {
        let name = Self.name(of: key)
        return name == masterPin || name == protectedCode || lockedConversation(name) != nil
    }

    static func lock(_ conversationId: String) -> String { lockPrefix + conversationId }

    /// La conversation dont ce nom porte le code.
    static func lockedConversation(_ name: String) -> String? {
        guard name.hasPrefix(lockPrefix), name != biometricState, !name.hasSuffix(throttleSuffix) else { return nil }
        let conversationId = String(name.dropFirst(lockPrefix.count))
        return conversationId.isEmpty ? nil : conversationId
    }
}

extension ConversationLockVault {
    /// L'appareil porte-t-il un code de chat, quel qu'il soit ? `nil` : le coffre ne se laisse pas énumérer.
    func holdsCodes() -> Bool? { accounts().map { $0.contains { ConversationLockKey.isCode($0) && read($0) != "" } } }

    /// Les conversations dont ce coffre tient un code. `nil` : il ne s'énumère pas.
    func lockedConversationIds() -> Set<String>? {
        accounts().map { keys in Set(keys.compactMap { ConversationLockKey.lockedConversation(ConversationLockKey.name(of: $0)) }) }
    }
}

/// **Le coffre vu d'UN compte** (#20764) : il n'y lit et n'y écrit que sous son nom. Tant que ce compte n'a pas reçu ce qui
/// lui revient des codes communs (`SharedLockInheritance`), il les lit encore : un code ne disparaît jamais en route. Ce
/// qu'il efface pendant ce temps laisse une valeur vide sous son nom, et la passation ne le lui rend pas.
struct AccountLockVault: ConversationLockVault {
    let device: ConversationLockVault
    let account: String
    let readsSharedCodes: @MainActor () -> Bool

    private func ownName(_ key: String) -> String { ConversationLockKey.scoped(key, to: account) }

    func read(_ key: String) -> String? {
        if let mine = device.read(ownName(key)) { return mine.isEmpty ? nil : mine }
        return readsSharedCodes() ? device.read(key) : nil
    }

    @discardableResult
    func write(_ value: String, for key: String) -> Bool { device.write(value, for: ownName(key)) }

    func delete(_ key: String) {
        guard readsSharedCodes(), device.read(key) != nil else { return device.delete(ownName(key)) }
        device.write("", for: ownName(key))
    }

    func accounts() -> [String]? {
        guard let keys = device.accounts() else { return nil }
        let mine = keys.filter { ConversationLockKey.account(of: $0) == account }.map(ConversationLockKey.name(of:))
        let shared = readsSharedCodes() ? keys.filter { ConversationLockKey.account(of: $0) == nil } : []
        return Set(mine).union(shared).filter { !hasErased($0) }.sorted()
    }

    /// Ce compte tient-il sa propre valeur sous ce nom, effacée comprise ?
    func decides(_ key: String) -> Bool { device.read(ownName(key)) != nil }

    func hasErased(_ key: String) -> Bool { device.read(ownName(key)) == "" }
}

/// **Le coffre quand personne n'est connecté** : il dit quels chats un compte de l'appareil a protégés, et rien d'autre.
/// Aucun code ne s'y essaie, faute d'un compte à qui compter les essais, et rien ne s'y écrit.
struct UnclaimedLockVault: ConversationLockVault {
    let device: ConversationLockVault

    func read(_ key: String) -> String? { nil }

    @discardableResult
    func write(_ value: String, for key: String) -> Bool { false }

    func delete(_ key: String) {}

    func accounts() -> [String]? {
        device.accounts()?.filter { device.read($0) != "" }.map(ConversationLockKey.name(of:))
    }
}

struct KeychainConversationLockVault: ConversationLockVault {
    let service: String

    init(service: String = "me.meeshy.app.conversation-locks") {
        self.service = service
    }

    private var serviceQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service
        ]
    }

    private func itemQuery(_ key: String) -> [String: Any] {
        serviceQuery.merging([kSecAttrAccount as String: key]) { _, account in account }
    }

    func read(_ key: String) -> String? {
        let query = itemQuery(key).merging([
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]) { _, option in option }
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// Mis à jour EN PLACE, ajouté seulement s'il n'existe pas : effacé
    /// d'abord, un ajout refusé laissait la conversation sans aucun code.
    ///
    /// La mise à jour pose aussi la classe d'accès : un élément des versions
    /// antérieures (`WhenUnlockedThisDeviceOnly`) passe en
    /// `AfterFirstUnlockThisDeviceOnly` à sa première réécriture. Un trousseau
    /// qui refuse l'attribut reçoit la seule valeur : l'élément n'est jamais
    /// effacé, rien ne garantissant que l'ajout suivrait.
    @discardableResult
    func write(_ value: String, for key: String) -> Bool {
        let data = Data(value.utf8)
        let migrated = update(key, with: [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ])
        switch migrated {
        case errSecSuccess:
            return true
        case errSecItemNotFound:
            return add(data, for: key)
        case errSecParam, errSecNoSuchAttr:
            return update(key, with: [kSecValueData as String: data]) == errSecSuccess
        default:
            return false
        }
    }

    private func update(_ key: String, with attributes: [String: Any]) -> OSStatus {
        SecItemUpdate(itemQuery(key) as CFDictionary, attributes as CFDictionary)
    }

    private func add(_ data: Data, for key: String) -> Bool {
        let item = itemQuery(key).merging([
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]) { _, attribute in attribute }
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    func delete(_ key: String) {
        SecItemDelete(itemQuery(key) as CFDictionary)
    }

    func accounts() -> [String]? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecReturnAttributes as String: true,
            kSecMatchLimit as String: kSecMatchLimitAll
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status != errSecItemNotFound else { return [] }
        guard status == errSecSuccess, let items = result as? [[String: Any]] else { return nil }
        return items.compactMap { $0[kSecAttrAccount as String] as? String }
    }
}
