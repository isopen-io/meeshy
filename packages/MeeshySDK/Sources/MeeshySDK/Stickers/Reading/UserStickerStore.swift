import Foundation

/// L'adresse SIGNÉE qu'un lecteur autorisé reçoit pour un sticker de bibliothèque (`GET /api/v1/stickers/:id`,
/// #23143) : courte, liée à lui, jamais publique. Elle change par pas de cinq minutes : les octets se gardent
/// sous l'identifiant, jamais sous l'adresse.
public struct UserStickerGrant: Decodable, Equatable, Sendable {
    public let id: String
    public let url: String
    public let mimeType: String
    public let width: Int
    public let height: Int
    public let animated: Bool

    public init(id: String, url: String, mimeType: String, width: Int, height: Int, animated: Bool) {
        self.id = id
        self.url = url
        self.mimeType = mimeType
        self.width = width
        self.height = height
        self.animated = animated
    }
}

/// Ce qui lit les stickers de bibliothèque d'autres comptes, cités par un message ou une publication.
public protocol UserStickerReading: Sendable {
    /// Les octets déjà lus dans cette session ; jamais de réseau.
    func storedData(for id: String) async -> Data?
    /// Les octets du sticker : de la mémoire, sinon l'adresse signée puis le fichier. Jette si le lecteur n'y a
    /// pas droit (le 404 d'un inconnu) ou si le fichier ne se lit pas.
    func data(for id: String) async throws -> Data
}

/// Un refus de la lecture d'un sticker de bibliothèque.
public enum UserStickerReadingError: Error, Equatable, Sendable {
    /// L'adresse servie ne pointe pas vers le serveur qui l'a signée.
    case foreignAddress
    case status(Int)
    case tooLarge
}

/// **Les stickers de bibliothèque qu'un lecteur voit cités (#23143, #23147).**
///
/// - L'adresse se demande sous le jeton du compte courant (`GET /stickers/:id`) ; seul un lecteur autorisé la
///   reçoit, tout autre lit le 404 d'un inconnu.
/// - Le fichier se lit SANS jeton (`GET /stickers/file/:token`, la passerelle rejoue la loi pour le lecteur
///   que le jeton nomme) et seulement sur le serveur qui a signé : une adresse vers un autre hôte est refusée.
/// - Les octets restent en MÉMOIRE, sous l'identifiant, bornés à `memoryBudget` : `Cache-Control: private`
///   interdit de les garder au-delà de ce que la passerelle accorde, et une session nouvelle redemande.
/// - Deux demandes simultanées du même sticker partagent une seule lecture.
public actor UserStickerStore: UserStickerReading {
    public static let shared = UserStickerStore()

    /// Un sticker de bibliothèque est un WebP de 512 px : quelques dizaines de Ko. 8 Mo en tiennent des centaines.
    public static let memoryBudget = 8 * 1024 * 1024
    /// Au-dessus du plus gros fichier que le portail des actifs produit.
    static let maxFileBytes = 2 * 1024 * 1024

    private let grant: @Sendable (String) async throws -> UserStickerGrant
    private let transport: any StickerPackTransporting
    private let serverOrigin: @Sendable () -> String
    private var memory: [String: Data] = [:]
    private var order: [String] = []
    private var reads: [String: Task<Data, any Error>] = [:]

    public init(
        grant: @escaping @Sendable (String) async throws -> UserStickerGrant = UserStickerStore.grantFromGateway,
        transport: any StickerPackTransporting = URLSessionStickerPackTransport(),
        serverOrigin: @escaping @Sendable () -> String = { MeeshyConfig.shared.serverOrigin }
    ) {
        self.grant = grant
        self.transport = transport
        self.serverOrigin = serverOrigin
    }

    /// L'adresse signée, demandée sous le jeton du compte courant.
    public static let grantFromGateway: @Sendable (String) async throws -> UserStickerGrant = { id in
        let response: APIResponse<UserStickerGrant> = try await APIClient.shared.request(StickersEndpoint.byId(id: id))
        return response.data
    }

    public func storedData(for id: String) -> Data? {
        memory[id]
    }

    public func data(for id: String) async throws -> Data {
        if let kept = memory[id] { return kept }
        if let pending = reads[id] { return try await pending.value }
        let read = Task { [grant, transport, serverOrigin] in
            try await Self.fetch(id: id, grant: grant, transport: transport, origin: serverOrigin())
        }
        reads[id] = read
        defer { reads[id] = nil }
        let data = try await read.value
        keep(data, for: id)
        return data
    }

    private static func fetch(id: String, grant: @Sendable (String) async throws -> UserStickerGrant,
                              transport: any StickerPackTransporting, origin: String) async throws -> Data {
        let granted = try await grant(id)
        guard let url = address(granted.url, origin: origin) else { throw UserStickerReadingError.foreignAddress }
        let response = try await transport.get(url, headers: [:])
        guard response.status == 200 else { throw UserStickerReadingError.status(response.status) }
        guard response.body.count <= maxFileBytes else { throw UserStickerReadingError.tooLarge }
        return response.body
    }

    /// L'adresse du fichier, sur le serveur qui l'a signée : un chemin (`/api/v1/stickers/file/…`) se pose sur
    /// son origine ; une adresse absolue n'est suivie que vers cette même origine.
    static func address(_ served: String, origin: String) -> URL? {
        guard let base = URL(string: origin), let host = base.host else { return nil }
        if served.hasPrefix("/") && !served.hasPrefix("//") { return URL(string: origin + served) }
        guard let url = URL(string: served), url.scheme == base.scheme, url.host == host, url.port == base.port
        else { return nil }
        return url
    }

    private func keep(_ data: Data, for id: String) {
        memory[id] = data
        order.removeAll { $0 == id }
        order.append(id)
        var total = memory.values.reduce(0) { $0 + $1.count }
        while total > Self.memoryBudget, let oldest = order.first, oldest != id {
            order.removeFirst()
            total -= memory.removeValue(forKey: oldest)?.count ?? 0
        }
    }
}
