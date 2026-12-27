import Foundation

// MARK: - Les services tiers que l'appareil appelle lui-même (#22989)

/// **Ce que `GET /api/v1/integrations` sert à iOS.** La passerelle DISTRIBUE la
/// clé de chaque service tiers que le client appelle lui-même, pour la
/// plateforme déclarée par `X-Meeshy-Platform` (posé par `ClientInfoProvider`).
/// `nil` : le service n'est pas configuré pour iOS, et la fonction qu'il porte
/// est ABSENTE — jamais grisée. Aucune clé ne s'embarque dans le binaire.
public struct ClientIntegrations: Decodable, Equatable, Sendable {
    public struct Key: Decodable, Equatable, Sendable {
        public let key: String
        public init(key: String) { self.key = key }
    }

    /// La recherche de GIF et de stickers de KLIPY.
    public let klipy: Key?

    public static let none = ClientIntegrations(klipy: nil)

    public init(klipy: Key?) {
        self.klipy = klipy.flatMap { Self.isWellFormed($0.key) ? $0 : nil }
    }

    private enum CodingKeys: String, CodingKey { case klipy }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.init(klipy: try? container.decodeIfPresent(Key.self, forKey: .klipy))
    }

    /// La grammaire de la passerelle : une clé s'écrit dans un CHEMIN chez le fournisseur.
    static func isWellFormed(_ key: String) -> Bool {
        (16...128).contains(key.count) && key.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }
    }
}

public protocol ClientIntegrationsProviding: Sendable {
    func integrations() async -> ClientIntegrations
    func forget() async
}

/// **Lue une fois par lancement, gardée en MÉMOIRE seulement** : une rotation de
/// clé dans le `.env` atteint l'app au lancement suivant, sans nouvelle version.
/// Un échec rend `none` (la fonction est absente) et ne se mémorise pas.
public actor ClientIntegrationsService: ClientIntegrationsProviding {
    public static let shared = ClientIntegrationsService()

    private let fetch: @Sendable @concurrent () async throws -> ClientIntegrations
    private var known: ClientIntegrations?
    private var inFlight: Task<ClientIntegrations?, Never>?
    /// Avance à chaque oubli : une réponse partie avant ne se mémorise plus après (#23139).
    private var generation = 0

    public init(fetch: @escaping @Sendable @concurrent () async throws -> ClientIntegrations = ClientIntegrationsService.gateway) {
        self.fetch = fetch
    }

    public func integrations() async -> ClientIntegrations {
        if let known { return known }
        let task = inFlight ?? Task { [fetch] in try? await fetch() }
        inFlight = task
        let asked = generation
        let served = await task.value
        guard asked == generation else { return served ?? .none }
        inFlight = nil
        known = served
        return served ?? .none
    }

    /// Un changement de compte relit la passerelle.
    public func forget() {
        generation &+= 1
        known = nil
        inFlight = nil
    }

    @Sendable
    @concurrent public static func gateway() async throws -> ClientIntegrations {
        let response: APIResponse<ClientIntegrations> = try await APIClient.shared.request(IntegrationsEndpoint.root)
        return response.data
    }
}
