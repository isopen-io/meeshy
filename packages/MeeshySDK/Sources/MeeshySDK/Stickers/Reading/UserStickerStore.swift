import CryptoKit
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
/// - **Ce qui est gardé l'est pour UN lecteur** : les octets, les lectures en vol et les refus se rangent sous
///   (serveur, empreinte du jeton courant, identifiant). Un autre compte, un autre serveur ou un jeton
///   renouvelé ne voient rien de ce que le précédent a lu, et redemandent leur propre adresse. Sans jeton,
///   rien ne se garde ni ne se lit.
/// - Les octets ne vivent pas plus longtemps que l'adresse qui les a servis (`grantLifetime`) : une révocation,
///   un retrait de la conversation ou une suppression se voient à la lecture suivante. Un refus se retient
///   `refusalLifetime`, pour qu'une liste qui défile ne redemande pas sans fin ce qu'on lui refuse.
/// - Tout reste en MÉMOIRE, borné à `memoryBudget` (`Cache-Control: private`) ; `purge()` vide tout à la
///   fermeture d'une session.
/// - Deux demandes simultanées du même sticker par le même lecteur partagent une seule lecture.
public actor UserStickerStore: UserStickerReading {
    public static let shared = UserStickerStore()

    /// Un sticker de bibliothèque est un WebP de 512 px : quelques dizaines de Ko. 8 Mo en tiennent des centaines.
    public static let memoryBudget = 8 * 1024 * 1024
    /// La durée d'une adresse signée (la passerelle la renouvelle par pas de cinq minutes).
    public static let grantLifetime: TimeInterval = 5 * 60
    public static let refusalLifetime: TimeInterval = 60
    /// Au-dessus du plus gros fichier que le portail des actifs produit.
    static let maxFileBytes = 2 * 1024 * 1024

    private struct Kept {
        let data: Data
        let at: Date
    }

    private let grant: @concurrent @Sendable (String) async throws -> UserStickerGrant
    private let transport: any StickerPackTransporting
    private let serverOrigin: @Sendable () -> String
    private let reader: @Sendable () -> String?
    private let clock: @Sendable () -> Date
    private var memory: [String: Kept] = [:]
    private var refusals: [String: Date] = [:]
    private var order: [String] = []
    private var reads: [String: Task<Data, any Error>] = [:]

    /// - Parameter reader: l'identité du LECTEUR courant, `nil` sans session ; par défaut l'empreinte du jeton
    ///   que porte le client d'API, la même qui accompagne la demande d'adresse.
    public init(
        grant: @escaping @concurrent @Sendable (String) async throws -> UserStickerGrant = UserStickerStore.grantFromGateway,
        transport: any StickerPackTransporting = URLSessionStickerPackTransport(),
        serverOrigin: @escaping @Sendable () -> String = { MeeshyConfig.shared.serverOrigin },
        reader: @escaping @Sendable () -> String? = UserStickerStore.currentReader,
        clock: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.grant = grant
        self.transport = transport
        self.serverOrigin = serverOrigin
        self.reader = reader
        self.clock = clock
    }

    /// L'adresse signée, demandée sous le jeton du compte courant.
    public static let grantFromGateway: @concurrent @Sendable (String) async throws -> UserStickerGrant = { id in
        let response: APIResponse<UserStickerGrant> = try await APIClient.shared.request(StickersEndpoint.byId(id: id))
        return response.data
    }

    /// L'empreinte du jeton courant : jamais le jeton lui-même, qui n'a rien à faire dans une clé de cache.
    public static let currentReader: @Sendable () -> String? = {
        APIClient.shared.authToken.map { token in
            SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
        }
    }

    public func storedData(for id: String) -> Data? {
        guard let key = key(for: id), let kept = memory[key] else { return nil }
        guard clock().timeIntervalSince(kept.at) < Self.grantLifetime else {
            forget(key)
            return nil
        }
        return kept.data
    }

    public func data(for id: String) async throws -> Data {
        guard let key = key(for: id) else { throw UserStickerReadingError.status(401) }
        if let kept = storedData(for: id) { return kept }
        if let refused = refusals[key], clock().timeIntervalSince(refused) < Self.refusalLifetime {
            throw UserStickerReadingError.status(404)
        }
        if let pending = reads[key] { return try await pending.value }
        let origin = serverOrigin()
        let read = Task { [grant, transport] in
            try await Self.fetch(id: id, grant: grant, transport: transport, origin: origin)
        }
        reads[key] = read
        defer { reads[key] = nil }
        do {
            let data = try await read.value
            keep(data, for: key)
            return data
        } catch {
            if Self.isRefusal(error) { refusals[key] = clock() }
            throw error
        }
    }

    /// Seul un REFUS de la passerelle se retient ; une coupure ou une annulation se retente à la lecture suivante.
    static func isRefusal(_ error: any Error) -> Bool {
        guard case .status(let status)? = error as? UserStickerReadingError else {
            return (error as? UserStickerReadingError) == .foreignAddress
        }
        return [403, 404, 410].contains(status)
    }

    /// Oublie tout : à la déconnexion et à la bascule de compte.
    public func purge() {
        memory = [:]
        refusals = [:]
        order = []
        reads.values.forEach { $0.cancel() }
        reads = [:]
    }

    private func key(for id: String) -> String? {
        reader().map { "\(serverOrigin())|\($0)|\(id)" }
    }

    private static func fetch(id: String, grant: @concurrent @Sendable (String) async throws -> UserStickerGrant,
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
        if served.hasPrefix("/") && !served.hasPrefix("//") && !served.hasPrefix("/\\") {
            return URL(string: origin + served)
        }
        guard let url = URL(string: served), url.scheme == base.scheme, url.host == host, url.port == base.port,
              url.user == nil
        else { return nil }
        return url
    }

    private func forget(_ key: String) {
        memory[key] = nil
        order.removeAll { $0 == key }
    }

    private func keep(_ data: Data, for key: String) {
        memory[key] = Kept(data: data, at: clock())
        refusals[key] = nil
        order.removeAll { $0 == key }
        order.append(key)
        var total = memory.values.reduce(0) { $0 + $1.data.count }
        while total > Self.memoryBudget, let oldest = order.first, oldest != key {
            order.removeFirst()
            total -= memory.removeValue(forKey: oldest)?.data.count ?? 0
        }
    }
}
