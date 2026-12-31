import Foundation

/// Les appels du dossier `KEPT`, à part de `KernelServiceProviding` : ses parts, sa validation et sa suppression passent
/// par les routes communes. La passerelle ne voit qu'un manifeste et un contenu scellés, jamais que c'est un message.
public protocol KernelKeptServiceProviding: Sendable {
    func status() async throws -> KernelStatus
    /// Pose la clé du dossier s'il n'en a pas. Rend la clé EN PLACE, qui peut être celle d'un autre appareil.
    func ensureKeptFolder(wrappedKey: String, session: String) async throws -> String
    func createKeptItem(_ item: KernelKeptDeposit, session: String) async throws -> KernelKeptCreated
    func keptItems(cursor: String?, session: String) async throws -> KernelKeptRows
    func keptItem(id: String, session: String) async throws -> KernelKeptRow
    func uploadPart(itemId: String, index: Int, bytes: Data, session: String) async throws
    func commitItem(itemId: String, session: String) async throws
    func downloadPart(itemId: String, index: Int, session: String) async throws -> Data
    func deleteItem(itemId: String, session: String) async throws
    /// Une page d'un dossier de messages, commun ou à part.
    func keptItems(in folder: String, cursor: String?, session: String) async throws -> KernelKeptRows
    /// Pose la clé d'un genre à part s'il n'en a pas. Rend la clé EN PLACE ; `nil` : il a déjà son code, lui seul l'ouvre.
    func ensureSeparateFolder(_ folder: KernelSeparateFolder, wrappedKey: String, session: String) async throws -> String?
    /// Change des éléments de dossier. Rend ceux qui y sont, qu'ils viennent d'y arriver ou qu'ils y étaient déjà.
    func moveKeptItems(_ items: [KernelKeptMove], from: String, to: String, session: String) async throws -> [String]
}

/// Sans dossier à part : une passerelle qui n'en sert pas.
public extension KernelKeptServiceProviding {
    func keptItems(in folder: String, cursor: String?, session: String) async throws -> KernelKeptRows {
        guard folder == KernelKept.folder else { throw KernelServiceError.unavailable }
        return try await keptItems(cursor: cursor, session: session)
    }

    func ensureSeparateFolder(_ folder: KernelSeparateFolder, wrappedKey: String, session: String) async throws -> String? {
        throw KernelServiceError.unavailable
    }

    func moveKeptItems(_ items: [KernelKeptMove], from: String, to: String, session: String) async throws -> [String] {
        throw KernelServiceError.unavailable
    }
}

/// Un élément à ranger ailleurs : la même DEK, enveloppée sous la clé de l'autre dossier.
public struct KernelKeptMove: Encodable, Equatable, Sendable {
    public let id: String
    public let wrappedDek: String

    public init(id: String, wrappedDek: String) {
        self.id = id
        self.wrappedDek = wrappedDek
    }
}

public struct KernelKeptDeposit: Equatable, Sendable {
    public let clientItemId: String
    public let encryptedManifest: String
    public let wrappedDek: String
    public let cipherSize: Int
    public let partCount: Int
}

/// `wrappedDek` : l'enveloppe que la passerelle TIENT, celle du premier essai si ce dépôt en est un nouveau. Elle ne se lit que
/// d'un élément à envoyer : celle d'un message déjà ajouté sans code est vide.
public struct KernelKeptCreated: Equatable, Sendable {
    public let id: String
    public let isCommitted: Bool
    public let wrappedDek: String?

    public init(id: String, isCommitted: Bool, wrappedDek: String?) {
        self.id = id
        self.isCommitted = isCommitted
        self.wrappedDek = wrappedDek
    }
}

public struct KernelKeptRow: KernelSealedRow, Decodable, Equatable, Sendable {
    public let id: String
    public let clientItemId: String
    public let partCount: Int
    public let encryptedManifest: String
    public let wrappedDek: String?
    public let createdAt: Date
    public let origin: String?
    public let depositSeal: String?
    public let depositKeyId: String?

    public init(id: String, clientItemId: String, partCount: Int, encryptedManifest: String, wrappedDek: String?, createdAt: Date,
                origin: String? = nil, depositSeal: String? = nil, depositKeyId: String? = nil) {
        self.id = id
        self.clientItemId = clientItemId
        self.partCount = partCount
        self.encryptedManifest = encryptedManifest
        self.wrappedDek = wrappedDek
        self.createdAt = createdAt
        self.origin = origin
        self.depositSeal = depositSeal
        self.depositKeyId = depositKeyId
    }
}

public struct KernelKeptRows: Equatable, Sendable {
    public let items: [KernelKeptRow]
    public let nextCursor: String?

    public init(items: [KernelKeptRow], nextCursor: String?) {
        self.items = items
        self.nextCursor = nextCursor
    }
}

extension KernelService: KernelKeptServiceProviding {
    public func ensureKeptFolder(wrappedKey: String, session: String) async throws -> String {
        struct Out: Decodable { let wrappedKey: String }
        let data = try await send(MeEndpoint.kernelFolders, method: "POST", json: ["folder": KernelKept.folder, "wrappedKey": wrappedKey], session: session)
        return try decode(Out.self, data).wrappedKey
    }

    struct KeptDepositBody: Encodable {
        let clientItemId: String
        let category = KernelKept.folder
        let encryptedManifest: String
        let wrappedDek: String
        let cipherSize: Int
        let partCount: Int
    }

    struct KeptCreatedBody: Decodable {
        let id: String
        let state: String?
        let wrappedDek: String
    }

    struct KeptPageBody: Decodable {
        struct Pagination: Decodable { let nextCursor: String? }
        let data: [KernelKeptRow]
        let pagination: Pagination?
    }

    public func createKeptItem(_ item: KernelKeptDeposit, session: String) async throws -> KernelKeptCreated {
        let body = KeptDepositBody(clientItemId: item.clientItemId, encryptedManifest: item.encryptedManifest,
                                   wrappedDek: item.wrappedDek, cipherSize: item.cipherSize, partCount: item.partCount)
        let out = try decode(KeptCreatedBody.self, try await send(MeEndpoint.kernelItems, method: "POST", json: body, session: session))
        return KernelKeptCreated(id: out.id, isCommitted: Self.isKept(out.state), wrappedDek: out.wrappedDek)
    }

    public func keptItems(cursor: String?, session: String) async throws -> KernelKeptRows {
        try await keptItems(in: KernelKept.folder, cursor: cursor, session: session)
    }

    public func ensureSeparateFolder(_ folder: KernelSeparateFolder, wrappedKey: String, session: String) async throws -> String? {
        struct Out: Decodable { let wrappedKey: String? }
        let data = try await send(MeEndpoint.kernelFolders, method: "POST", json: ["folder": folder.rawValue, "wrappedKey": wrappedKey], session: session)
        return try decode(Out.self, data).wrappedKey
    }

    struct MoveBody: Encodable {
        let from: String
        let to: String
        let items: [KernelKeptMove]
    }

    public func moveKeptItems(_ items: [KernelKeptMove], from: String, to: String, session: String) async throws -> [String] {
        struct Out: Decodable { let moved: [String]; let already: [String]? }
        let body = MoveBody(from: from, to: to, items: items)
        let out = try decode(Out.self, try await send(MeEndpoint.kernelItemsMove, method: "POST", json: body, session: session))
        return out.moved + (out.already ?? [])
    }

    public func keptItems(in folder: String, cursor: String?, session: String) async throws -> KernelKeptRows {
        var query = [URLQueryItem(name: "category", value: folder), URLQueryItem(name: "limit", value: "60")]
        if let cursor { query.append(URLQueryItem(name: "cursor", value: cursor)) }
        let data = try await send(MeEndpoint.kernelItems, method: "GET", query: query, session: session)
        let page = try MeeshyCoders.decoder(.api).decode(KeptPageBody.self, from: data)
        return KernelKeptRows(items: page.data, nextCursor: page.pagination?.nextCursor)
    }

    public func keptItem(id: String, session: String) async throws -> KernelKeptRow {
        try decode(KernelKeptRow.self, try await send(MeEndpoint.kernelItemsById(id: id), method: "GET", session: session))
    }
}
