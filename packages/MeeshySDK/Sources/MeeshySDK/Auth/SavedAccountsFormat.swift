import Foundation
import os

/// La liste des comptes, telle que le trousseau la garde (#8286, #21244).
struct SavedAccountsFormat {
    let keychain: any KeychainStoring
    let key: String

    /// Les comptes, du plus récemment utilisé au plus ancien. Une entrée écrite
    /// avant que les comptes ne retiennent leur environnement reçoit
    /// `fallbackOrigin`, et la liste est réécrite une fois pour toutes : un
    /// changement d'environnement plus tard ne la déplacera pas.
    func load(fallbackOrigin: String) -> [SavedAccount] {
        guard let json = keychain.load(forKey: key, account: nil), let data = json.data(using: .utf8) else { return [] }
        let decoder = JSONDecoder()
        decoder.userInfo[SavedAccount.fallbackServerOriginKey] = Self.migrationOrigin(current: fallbackOrigin)
        let accounts: [SavedAccount]
        do {
            accounts = try decoder.decode([SavedAccount].self, from: data)
        } catch {
            Logger.auth.error("Failed to decode saved accounts from keychain: \(error.localizedDescription, privacy: .public)")
            return []
        }
        let sorted = Self.mostRecentFirst(accounts)
        if Self.lacksServerOrigin(data) { save(sorted) }
        return sorted
    }

    /// Une liste vide se relit au trousseau avant qu'on y ajoute un compte (#20764) : un lancement en arrière-plan
    /// rafraîchit un jeton sans l'avoir lue, et l'écrire telle quelle oubliait tous les autres comptes de l'appareil.
    func known(_ accounts: [SavedAccount]) -> [SavedAccount] {
        accounts.isEmpty ? load(fallbackOrigin: MeeshyConfig.shared.persistedServerOrigin) : accounts
    }

    func save(_ accounts: [SavedAccount]) {
        do {
            let data = try JSONEncoder().encode(accounts)
            guard let json = String(data: data, encoding: .utf8) else {
                Logger.auth.error("Failed to convert saved accounts to UTF8 string")
                return
            }
            try keychain.save(json, forKey: key, account: nil)
        } catch {
            Logger.auth.error("Failed to persist saved accounts to keychain: \(error.localizedDescription, privacy: .public)")
        }
    }

    /// La liste après l'ouverture d'une session de `user` : son entrée devient
    /// la plus récente, dans `serverOrigin`. `keepsSession` absent garde le
    /// choix déjà fait — `true` pour un compte neuf.
    static func upserting(
        _ user: MeeshyUser, keepsSession: Bool?, serverOrigin: String, into accounts: [SavedAccount]
    ) -> [SavedAccount] {
        let known = accounts.first { $0.id == user.id }
        let account = SavedAccount(
            id: user.id, username: user.username, displayName: user.displayName, avatarURL: user.avatar,
            lastActiveAt: Date(), keepsSession: keepsSession ?? known?.keepsSession ?? true, serverOrigin: serverOrigin
        )
        guard let idx = accounts.firstIndex(where: { $0.id == user.id }) else { return [account] + accounts }
        var updated = accounts
        updated[idx] = account
        return updated
    }

    /// D4 — une clé secondaire stable (`id`) : deux comptes au même
    /// `lastActiveAt` ne s'échangent pas d'un démarrage à froid au suivant.
    static func mostRecentFirst(_ accounts: [SavedAccount]) -> [SavedAccount] {
        accounts.sorted { a, b in
            if a.lastActiveAt != b.lastActiveAt { return a.lastActiveAt > b.lastActiveAt }
            return a.id < b.id
        }
    }

    /// L'origine prêtée à une entrée d'avant #21244, dont l'émetteur des jetons
    /// est inconnu : l'environnement courant s'il est un serveur Meeshy, la
    /// production sinon. Un jeton ancien ne part jamais vers un hôte tiers.
    static func migrationOrigin(current: String) -> String {
        let environment = MeeshyConfig.ServerEnvironment.resolving(origin: current).environment
        switch environment {
        case .production, .staging: return environment.origin
        case .localhost, .custom: return MeeshyConfig.ServerEnvironment.production.origin
        }
    }

    private struct OriginProbe: Decodable {
        let serverOrigin: String?
    }

    /// Une entrée au moins a-t-elle été écrite avant #21244 ?
    static func lacksServerOrigin(_ data: Data) -> Bool {
        guard let probes = try? JSONDecoder().decode([OriginProbe].self, from: data) else { return false }
        return probes.contains { $0.serverOrigin == nil }
    }
}

/// La session GARDÉE d'un compte qui n'est pas actif, fermée par l'appareil
/// (#21244) : ses jetons quittent le trousseau, son cache mis de côté est
/// oublié. Rend le jeton à fermer côté passerelle, que la sortie envoie au
/// serveur du compte (`account.serverOrigin`) et à aucun autre.
@MainActor
struct KeptSessionRelease {
    let keychain: any KeychainStoring

    func release(_ account: SavedAccount) -> String? {
        let userId = account.id
        let token = keychain.load(forKey: AuthStorageKeys.token(for: userId), account: nil)
        [AuthStorageKeys.token(for: userId), AuthStorageKeys.sessionToken(for: userId), AuthStorageKeys.user(for: userId),
         AuthStorageKeys.tokenDate(for: userId), AuthStorageKeys.pendingProfile(for: userId)]
            .forEach { keychain.delete(forKey: $0, account: nil) }
        if let key = account.cacheKey { CacheAccountBinder.shared.forget(key) }
        return token
    }
}
