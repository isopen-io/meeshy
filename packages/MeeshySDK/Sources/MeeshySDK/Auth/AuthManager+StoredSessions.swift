import Foundation

extension AuthManager {

    /// Retire de l'appareil toutes les sessions qu'il garde, celle du compte actif et celles des autres comptes. Les comptes
    /// restent dans la liste, où chacun redemande son mot de passe. À appeler avant `checkExistingSession()` : sans effet
    /// sur une session déjà ouverte, que seule la déconnexion referme.
    public func closeStoredSessions() {
        guard !isAuthenticated else { return }
        loadSavedAccounts()
        let store = AuthProfileKeychainStore(keychain: keychain)
        Set(savedAccounts.map(\.id) + [activeUserId].compactMap { $0 }).forEach { userId in
            store.eraseSession(userId: userId)
            store.clearPendingProfile(userId: userId)
        }
        [AuthStorageKeys.legacyToken, AuthStorageKeys.legacyUser].forEach { keychain.delete(forKey: $0, account: nil) }
        SessionSnapshotStore.wipe()
        APIClient.shared.authToken = nil
        APIClient.shared.registeredSessionToken = nil
        activeUserId = nil
    }
}
