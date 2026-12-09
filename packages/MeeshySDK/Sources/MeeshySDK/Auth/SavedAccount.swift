import Foundation

// MARK: - Saved Account (multi-account support)

public struct SavedAccount: Codable, Identifiable, Sendable {
    public let id: String         // userId
    public let username: String
    public let displayName: String?
    public let avatarURL: String?
    public let lastActiveAt: Date
    /// #8286 — la session de ce compte survit-elle quand on le QUITTE ?
    /// `true` pour le premier compte de l'appareil ; au-delà, la case
    /// « Rester connecté sur cet appareil » de la connexion.
    public let keepsSession: Bool
    /// #21244 — le serveur qui a émis la session de ce compte. Le reprendre
    /// applique d'abord cet environnement : son jeton ne part jamais ailleurs.
    public let serverOrigin: String

    /// La clé `userInfo` du décodeur qui porte l'origine d'une entrée écrite
    /// avant #21244 ; sans elle, l'origine persistée de l'appareil.
    public static let fallbackServerOriginKey = CodingUserInfoKey(rawValue: "meeshy.savedAccount.fallbackServerOrigin")!

    /// Un nom d'affichage vide ou blanc n'en est pas un : le pseudo le remplace.
    public var shortName: String {
        guard let name = displayName?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return username }
        return name
    }

    /// Le cas nominal : la production ne se signale pas.
    public var isProduction: Bool {
        MeeshyConfig.ServerEnvironment.resolving(origin: serverOrigin).environment == .production
    }

    /// Ce que la rangée du sélecteur dit d'un compte HORS production : le nom
    /// de l'environnement, ou l'hôte d'un serveur personnalisé.
    public var environmentLabel: String? {
        let resolved = MeeshyConfig.ServerEnvironment.resolving(origin: serverOrigin)
        switch resolved.environment {
        case .production: return nil
        case .custom: return URL(string: serverOrigin)?.host ?? serverOrigin
        case .staging, .localhost: return resolved.environment.label
        }
    }

    /// La clé des données locales du compte, dans SON environnement (#21244) :
    /// un compte de staging garde sa base même quand l'appareil est en production.
    public var cacheKey: MessageStoreAccountKey? {
        MessageStoreAccountKey(userId: id, serverOrigin: serverOrigin)
    }

    public init(
        id: String,
        username: String,
        displayName: String?,
        avatarURL: String?,
        lastActiveAt: Date,
        keepsSession: Bool = true,
        serverOrigin: String = MeeshyConfig.ServerEnvironment.production.origin
    ) {
        self.id = id
        self.username = username
        self.displayName = displayName
        self.avatarURL = avatarURL
        self.lastActiveAt = lastActiveAt
        self.keepsSession = keepsSession
        self.serverOrigin = serverOrigin
    }

    private enum CodingKeys: String, CodingKey {
        case id, username, displayName, avatarURL, lastActiveAt, keepsSession, serverOrigin
    }

    /// Une entrée écrite avant #8286 n'a pas `keepsSession` : tout compte
    /// gardait alors sa session, l'absence vaut donc `true`. Une entrée écrite
    /// avant #21244 n'a pas `serverOrigin` : l'appareil n'avait alors qu'un
    /// environnement, celui qu'il garde au moment de la migration.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        username = try container.decode(String.self, forKey: .username)
        displayName = try container.decodeIfPresent(String.self, forKey: .displayName)
        avatarURL = try container.decodeIfPresent(String.self, forKey: .avatarURL)
        lastActiveAt = try container.decode(Date.self, forKey: .lastActiveAt)
        keepsSession = try container.decodeIfPresent(Bool.self, forKey: .keepsSession) ?? true
        serverOrigin = try container.decodeIfPresent(String.self, forKey: .serverOrigin)
            ?? (decoder.userInfo[Self.fallbackServerOriginKey] as? String)
            ?? MeeshyConfig.shared.persistedServerOrigin
    }
}
