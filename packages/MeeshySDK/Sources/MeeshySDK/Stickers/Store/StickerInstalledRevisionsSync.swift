import Foundation

/// Une synchronisation des packs installés, telle que l'hôte la lit.
public struct StickerInstalledRevisionsReport: Sendable, Equatable {
    /// Les versions des packs installés, dans l'ordre de l'étagère.
    public let revisions: [StickerPackRevisionKey]
    /// `true` quand la liste diffère de celle que l'appareil gardait ; jamais après un 304.
    public let changed: Bool
    /// Les versions dont le manifeste n'a pas répondu, dans l'ordre de l'étagère : la synchronisation
    /// suivante les redemande.
    public let unavailable: [StickerPackRevisionKey]

    public init(revisions: [StickerPackRevisionKey], changed: Bool, unavailable: [StickerPackRevisionKey]) {
        self.revisions = revisions
        self.changed = changed
        self.unavailable = unavailable
    }
}

/// Ce qui tient à jour, sur l'appareil, les versions des packs installés et leurs manifestes.
public protocol StickerInstalledRevisionsSyncing: Sendable {
    /// Une requête conditionnelle, puis les manifestes qui manquent. Jette `StickerStoreError`, ou
    /// `CancellationError` quand `forget()` l'arrête.
    func sync() async throws -> StickerInstalledRevisionsReport

    /// La dernière liste reçue par le compte connecté, gardée sur l'appareil ; `nil` avant la première, ou
    /// quand celle qui est gardée est d'un autre compte. Jamais de réseau.
    func storedRevisions() async -> [StickerPackRevisionKey]?

    /// Oublie la liste et son validateur : le compte qui les a reçus s'en va.
    func forget() async
}

/// **La synchronisation des packs installés (#23143, #23147)** — `GET /api/v1/sticker-packs/installed/revisions`.
///
/// - UNE requête par synchronisation, conditionnelle : la liste gardée et son empreinte (`ETag`) partent en
///   `If-None-Match`. Rien n'a changé ⇒ 304, et c'est la seule requête : aucun octet de manifeste ne repart.
/// - Une version que l'appareil n'a pas voit son manifeste téléchargé une fois pour toutes ; celle qui ne
///   répond pas est rendue `unavailable`, et redemandée à la synchronisation suivante.
/// - La liste se garde avec son validateur et le compte qui l'a reçue, d'un lancement à l'autre, et se sert
///   avant le réseau — à ce compte seul : un autre compte ne la voit pas, et son validateur ne part pas avec
///   lui, même quand `forget()` n'a pas été appelé.
/// - Elle exige un compte : sans jeton ni identifiant, rien ne part (`refused(status: 401)`). Une
///   synchronisation que `forget()` arrête ne rend pas la liste du compte parti.
///
/// `Application Support/meeshy-sticker-installed-revisions.json`, hors sauvegarde.
public actor StickerInstalledRevisionsSync: StickerInstalledRevisionsSyncing {
    public static let shared = StickerInstalledRevisionsSync()

    private struct Saved: Codable, Sendable {
        let account: String
        let etag: String?
        let revisions: [StickerPackRevisionKey]
    }

    private let file: URL
    private let manifests: any StickerPackRevisionStoreProviding
    private let transport: any StickerPackTransporting
    private let apiBaseURL: @Sendable () -> String
    private let credential: @Sendable () -> String?
    private let account: @Sendable @concurrent () async -> String?
    private let identity: @Sendable @concurrent () async -> [String: String]
    private let retry: StickerPackRetry
    private var saved: Saved?
    private var loaded = false
    private var generation = 0
    private var running: Task<StickerInstalledRevisionsReport, any Error>?

    public init(
        file: URL = StickerInstalledRevisionsSync.defaultFile,
        revisions: any StickerPackRevisionStoreProviding = StickerPackRevisionStore.shared,
        transport: any StickerPackTransporting = URLSessionStickerPackTransport(),
        apiBaseURL: @escaping @Sendable () -> String = { MeeshyConfig.shared.apiBaseURL },
        credential: @escaping @Sendable () -> String? = { APIClient.shared.authToken },
        account: @escaping @Sendable @concurrent () async -> String? = {
            await MainActor.run { AuthManager.shared.currentUser?.id }
        },
        identity: @escaping @Sendable @concurrent () async -> [String: String] = { await ClientInfoProvider.shared.buildHeaders() },
        retry: StickerPackRetry = .standard
    ) {
        self.file = file
        self.manifests = revisions
        self.transport = transport
        self.apiBaseURL = apiBaseURL
        self.credential = credential
        self.account = account
        self.identity = identity
        self.retry = retry
    }

    public static var defaultFile: URL {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return support.appendingPathComponent("meeshy-sticker-installed-revisions.json")
    }

    public func sync() async throws -> StickerInstalledRevisionsReport {
        if let running { return try await running.value }
        let task = Task { try await self.synchronize() }
        running = task
        defer { if running == task { running = nil } }
        return try await task.value
    }

    public func storedRevisions() async -> [StickerPackRevisionKey]? {
        guard let owner = await account() else { return nil }
        return load(for: owner)?.revisions
    }

    /// La synchronisation qui court pour ce compte s'arrête, et la suivante repart de rien.
    public func forget() {
        generation += 1
        running?.cancel()
        running = nil
        saved = nil
        loaded = true
        try? FileManager.default.removeItem(at: file)
    }

    private func synchronize() async throws -> StickerInstalledRevisionsReport {
        let started = generation
        guard let token = credential(), !token.isEmpty, let owner = await account(), !owner.isEmpty else {
            throw StickerStoreError.refused(status: 401)
        }
        let address = StickerPacksEndpoint.installedRevisions.absoluteURLString(apiBaseURL: apiBaseURL())
        guard let url = URL(string: address) else { throw StickerStoreError.unreachable }
        let known = load(for: owner)
        var headers = await identity()
        headers["Authorization"] = "Bearer \(token)"
        headers["Accept"] = "application/json"
        if let etag = known?.etag { headers["If-None-Match"] = etag }
        let response = try await retry.response(from: transport, url: url, headers: headers)
        let current: [StickerPackRevisionKey]
        switch response.status {
        case 304:
            guard let known else { throw StickerStoreError.refused(status: 304) }
            current = known.revisions
        case 200:
            guard let read = Self.pairs(in: response.body) else { throw StickerStoreError.corrupt }
            if generation == started { save(Saved(account: owner, etag: response.etag, revisions: read)) }
            current = read
        default:
            throw StickerStoreError.refused(status: response.status)
        }
        let unavailable = await fetchMissing(current)
        guard generation == started else { throw CancellationError() }
        return StickerInstalledRevisionsReport(revisions: current, changed: current != known?.revisions,
                                               unavailable: unavailable)
    }

    /// Télécharge, ensemble, les manifestes que l'appareil n'a pas ; rend ceux qui n'ont pas répondu, dans
    /// l'ordre de l'étagère.
    private func fetchMissing(_ keys: [StickerPackRevisionKey]) async -> [StickerPackRevisionKey] {
        let store = manifests
        var missing: [StickerPackRevisionKey] = []
        for key in keys {
            let present = await store.hasRevision(key)
            if !present { missing.append(key) }
        }
        let failed = await withTaskGroup(of: StickerPackRevisionKey?.self,
                                         returning: Set<StickerPackRevisionKey>.self) { group in
            for key in missing {
                group.addTask { (try? await store.revision(key)) == nil ? key : nil }
            }
            var failed = Set<StickerPackRevisionKey>()
            for await key in group {
                if let key { failed.insert(key) }
            }
            return failed
        }
        return keys.filter(failed.contains)
    }

    /// La liste gardée, si c'est `owner` qui l'a reçue.
    private func load(for owner: String) -> Saved? {
        if !loaded {
            loaded = true
            saved = (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Saved.self, from: $0) }
        }
        guard let saved, saved.account == owner else { return nil }
        return saved
    }

    private func save(_ state: Saved) {
        saved = state
        loaded = true
        bestEffort("stickers.installed.save", category: .cache) {
            let data = try JSONEncoder().encode(state)
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: file, options: .atomic)
            var excluded = URLResourceValues()
            excluded.isExcludedFromBackup = true
            var location = file
            try location.setResourceValues(excluded)
        }
    }

    /// Les paires d'une réponse `{ success, data: { revisions } }` ; `nil` quand ce n'en est pas une.
    static func pairs(in body: Data) -> [StickerPackRevisionKey]? {
        guard let envelope = try? JSONDecoder().decode(StickerJSONValue.self, from: body),
              case .bool(true)? = envelope["success"] else { return nil }
        return StickerPackRevisionKey.list(in: envelope["data"])
    }
}
