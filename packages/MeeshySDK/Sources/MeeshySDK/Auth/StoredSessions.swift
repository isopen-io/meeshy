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
}
