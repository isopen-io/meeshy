import Foundation

/// Les sessions que l'appareil garde au trousseau, celle du compte actif et celles des autres comptes.
@MainActor
public enum StoredSessions {

    /// Les retire toutes. Les comptes restent dans la liste, où chacun redemande son mot de passe. À appeler avant
    /// `AuthManager.checkExistingSession()` : sans effet sur une session déjà ouverte, que seule la déconnexion referme.
    public static func close(of auth: AuthManager = .shared) {
        guard !auth.isAuthenticated else { return }
        auth.loadSavedAccounts()
        let store = AuthProfileKeychainStore(keychain: auth.keychain)
        Set(auth.savedAccounts.map(\.id) + [auth.activeUserId].compactMap { $0 }).forEach { userId in
            store.eraseSession(userId: userId)
            store.clearPendingProfile(userId: userId)
        }
        [AuthStorageKeys.legacyToken, AuthStorageKeys.legacyUser].forEach { auth.keychain.delete(forKey: $0, account: nil) }
        SessionSnapshotStore.wipe()
        APIClient.shared.authToken = nil
        APIClient.shared.registeredSessionToken = nil
        auth.activeUserId = nil
    }

    /// Les comptes que l'appareil garde, listés ou actif, lus sans ouvrir de session (#20764). `nil` : le trousseau ne
    /// répond pas, ou la liste ne se lit pas ; jamais confondu avec « aucun compte ».
    public static func accountIds() -> Set<String>? {
        accountIds(reading: KeychainManager.shared.answer) { key in
            UserDefaults.standard.string(forKey: key)
                ?? UserDefaults.standard.data(forKey: key).flatMap { String(data: $0, encoding: .utf8) }
        }
    }

    /// `former` : ce que `LegacyAuthKeyMigration` n'a pas encore déplacé au trousseau, et qu'elle n'y écrit que s'il est vide.
    static func accountIds(reading answer: (String) -> KeychainRead, former: (String) -> String? = { _ in nil }) -> Set<String>? {
        func read(_ key: String) -> KeychainRead {
            guard case .absent = answer(key), let kept = former(key) else { return answer(key) }
            return .value(kept)
        }
        guard let listed = ids(read(AuthStorageKeys.savedAccounts), as: [AccountProbe].self, { $0.map(\.id) }) else { return nil }
        let historic: Set<String>
        switch read(AuthStorageKeys.legacyUser) {
        case .value(let json): historic = ids(.value(json), as: AccountProbe.self, { [$0.id] }) ?? []
        case .absent: historic = []
        case .unavailable: return nil
        }
        switch read(PersistedActiveUser.key) {
        case .value(let active): return listed.union(historic).union([active])
        case .absent: return listed.union(historic)
        case .unavailable: return nil
        }
    }

    private struct AccountProbe: Decodable {
        let id: String
    }

    private static func ids<Stored: Decodable>(_ read: KeychainRead, as type: Stored.Type, _ ids: (Stored) -> [String]) -> Set<String>? {
        switch read {
        case .value(let json): return (try? JSONDecoder().decode(type, from: Data(json.utf8))).map { Set(ids($0)) }
        case .absent: return []
        case .unavailable: return nil
        }
    }
}
