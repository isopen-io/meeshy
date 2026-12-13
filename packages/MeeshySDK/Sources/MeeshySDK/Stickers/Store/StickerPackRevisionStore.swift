import Foundation

/// Ce qui garde les manifestes des versions de pack sur l'appareil.
public protocol StickerPackRevisionStoreProviding: Sendable {
    /// Le manifeste de la version `key` : de la mémoire, du disque ou du cache pré-rempli, sinon téléchargé
    /// (`GET /api/v1/sticker-packs/:slug/revisions/:rev`, public, sans jeton), jugé, puis gardé pour toujours.
    /// Jette `StickerStoreError`.
    func revision(_ key: StickerPackRevisionKey) async throws -> StickerPackRevision

    /// Le même s'il est déjà sur l'appareil ; jamais de réseau.
    func storedRevision(_ key: StickerPackRevisionKey) async -> StickerPackRevision?

    /// L'appareil porte-t-il ce manifeste ? Sans le lire : c'est la question d'une synchronisation.
    func hasRevision(_ key: StickerPackRevisionKey) async -> Bool
}

/// **Les manifestes des versions de pack, sur l'appareil (#23143, #23147).**
///
/// - Une version est IMMUABLE : son manifeste se télécharge une fois et se garde pour toujours, un fichier par
///   paire (`<slug>@<rev>.json`), sans expiration ni revalidation.
/// - Rien ne se garde sans passer le juge du format (`StickerPackRevision.read`) et sans nommer la version
///   demandée ; des octets qui contredisent l'empreinte que la passerelle sert avec eux (`ETag`) sont refusés.
/// - Le cache pré-rempli sert les paires que son index cite, sans rien copier.
/// - Les derniers manifestes lus restent en mémoire, sous un budget d'octets (`memoryBudget`) : une bulle qui
///   repasse ne relit pas le disque, et un gros pack ne retient que lui.
/// - Un fichier gardé que le juge refuse s'efface : l'appareil ne croit plus porter ce manifeste, et la
///   synchronisation suivante le retélécharge.
///
/// `Application Support/meeshy-sticker-revisions`, hors sauvegarde : un message cite sa version des années
/// après sa publication.
public actor StickerPackRevisionStore: StickerPackRevisionStoreProviding, StickerPackManifestProviding {
    public static let shared = StickerPackRevisionStore()

    /// Au-dessus du pire manifeste valide (13,7 Mo, #23201) : aucun manifeste que le juge admet n'est refusé
    /// au poids, en attendant le plafond commun que #23201 inscrira dans les bornes du format.
    static let maxManifestBytes = 16 * 1024 * 1024
    /// Les octets des manifestes gardés en mémoire. Les vingt manifestes officiels (#23144) en pèsent 3,5 Mio
    /// ensemble (le plus lourd, `meeshy-fait-main`, 0,72 Mio) : l'étagère entière y tient.
    public static let memoryBudget = 4 * 1024 * 1024

    private struct Remembered {
        let revision: StickerPackRevision
        let weight: Int
        /// L'empreinte SHA-256 des octets gardés (#23431) : ce qu'un sticker scellé cite.
        let digest: String

        init(revision: StickerPackRevision, data: Data) {
            self.revision = revision
            self.weight = data.count
            self.digest = StickerAssetStore.digest(data)
        }

        var manifest: StickerPackManifest { StickerPackManifest(revision: revision, digest: digest) }
    }

    private let directory: URL
    private let prefilled: StickerPrefilledCache?
    private let transport: any StickerPackTransporting
    private let apiBaseURL: @Sendable () -> String
    private let retry: StickerPackRetry
    private let memoryBudget: Int
    private var memory: [StickerPackRevisionKey: Remembered] = [:]
    private var recency: [StickerPackRevisionKey] = []
    private var memoryWeight = 0
    private var downloads: [StickerPackRevisionKey: Task<Remembered, any Error>] = [:]

    public init(
        directory: URL = StickerPackRevisionStore.defaultDirectory,
        prefilled: StickerPrefilledCache? = StickerPrefilledCache.bundled(),
        transport: any StickerPackTransporting = URLSessionStickerPackTransport(),
        apiBaseURL: @escaping @Sendable () -> String = { MeeshyConfig.shared.apiBaseURL },
        retry: StickerPackRetry = .standard,
        memoryBudget: Int = StickerPackRevisionStore.memoryBudget
    ) {
        self.directory = directory
        self.prefilled = prefilled
        self.transport = transport
        self.apiBaseURL = apiBaseURL
        self.retry = retry
        self.memoryBudget = memoryBudget
    }

    public static var defaultDirectory: URL {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return support.appendingPathComponent("meeshy-sticker-revisions", isDirectory: true)
    }

    public func revision(_ key: StickerPackRevisionKey) async throws -> StickerPackRevision {
        try await entry(key).revision
    }

    public func storedRevision(_ key: StickerPackRevisionKey) -> StickerPackRevision? {
        storedEntry(key)?.revision
    }

    public func storedManifest(_ key: StickerPackRevisionKey) -> StickerPackManifest? {
        storedEntry(key)?.manifest
    }

    public func manifest(_ key: StickerPackRevisionKey) async throws -> StickerPackManifest {
        try await entry(key).manifest
    }

    private func entry(_ key: StickerPackRevisionKey) async throws -> Remembered {
        if let kept = storedEntry(key) { return kept }
        if let running = downloads[key] { return try await running.value }
        let download = Task { try await self.download(key) }
        downloads[key] = download
        defer { downloads[key] = nil }
        return try await download.value
    }

    private func storedEntry(_ key: StickerPackRevisionKey) -> Remembered? {
        if let kept = memory[key] {
            remember(kept, as: key)
            return kept
        }
        let file = location(of: key)
        if let data = try? Data(contentsOf: file) {
            if let revision = Self.judge(data, as: key) {
                let kept = Remembered(revision: revision, data: data)
                remember(kept, as: key)
                return kept
            }
            try? FileManager.default.removeItem(at: file)
        }
        guard let data = prefilled?.manifestData(key), let revision = Self.judge(data, as: key) else { return nil }
        let kept = Remembered(revision: revision, data: data)
        remember(kept, as: key)
        return kept
    }

    public func hasRevision(_ key: StickerPackRevisionKey) -> Bool {
        memory[key] != nil || FileManager.default.fileExists(atPath: location(of: key).path)
            || prefilled?.hasManifest(key) == true
    }

    /// Les versions que la mémoire garde, de la moins récemment lue à la plus récente, et leur poids.
    var resident: (keys: [StickerPackRevisionKey], bytes: Int) { (recency, memoryWeight) }

    private func download(_ key: StickerPackRevisionKey) async throws -> Remembered {
        let endpoint = StickerPacksEndpoint.bySlugRevisionsByRev(slug: key.slug, rev: String(key.rev))
        guard let url = URL(string: endpoint.absoluteURLString(apiBaseURL: apiBaseURL())) else {
            throw StickerStoreError.unreachable
        }
        let response = try await retry.response(from: transport, url: url, headers: ["Accept": "application/json"])
        guard response.status == 200 else { throw StickerStoreError.refused(status: response.status) }
        guard Self.agreesWithItsETag(response), let revision = Self.judge(response.body, as: key) else {
            throw StickerStoreError.corrupt
        }
        keep(response.body, as: key)
        let kept = Remembered(revision: revision, data: response.body)
        remember(kept, as: key)
        return kept
    }

    /// Écrit un manifeste jugé, dans un dossier hors sauvegarde recréé s'il le faut. Un disque qui refuse
    /// l'écriture ne refuse pas le manifeste : il sert sans être gardé, et l'échec se journalise.
    private func keep(_ data: Data, as key: StickerPackRevisionKey) {
        bestEffort("stickers.revisions.keep", category: .cache) {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            var excluded = URLResourceValues()
            excluded.isExcludedFromBackup = true
            var folder = directory
            try folder.setResourceValues(excluded)
            try data.write(to: location(of: key), options: .atomic)
        }
    }

    /// Le plus récent reste toujours, même seul au-dessus du budget.
    private func remember(_ entry: Remembered, as key: StickerPackRevisionKey) {
        if let previous = memory.updateValue(entry, forKey: key) { memoryWeight -= previous.weight }
        memoryWeight += entry.weight
        recency.removeAll { $0 == key }
        recency.append(key)
        while recency.count > 1, memoryWeight > memoryBudget {
            let oldest = recency.removeFirst()
            memoryWeight -= memory.removeValue(forKey: oldest)?.weight ?? 0
        }
    }

    private func location(of key: StickerPackRevisionKey) -> URL {
        directory.appendingPathComponent(key.fileName)
    }

    /// Le manifeste que ces octets portent, s'il passe le juge et se dit de la version demandée.
    static func judge(_ data: Data, as key: StickerPackRevisionKey) -> StickerPackRevision? {
        guard data.count <= maxManifestBytes,
              let revision = try? JSONDecoder().decode(StickerPackRevision.self, from: data),
              revision.pack == key.slug, revision.rev == key.rev else { return nil }
        return revision
    }

    /// L'empreinte que la passerelle sert avec un manifeste (`ETag` fort, ou affaibli par un intermédiaire)
    /// engage ses octets ; un validateur qui n'est pas une empreinte n'engage rien.
    static func agreesWithItsETag(_ response: StickerPackResponse) -> Bool {
        guard let etag = response.etag else { return true }
        let opaque = etag.hasPrefix("W/") ? String(etag.dropFirst(2)) : etag
        let tag = opaque.trimmingCharacters(in: CharacterSet(charactersIn: "\""))
        guard StickerRefPattern.isLowerHex(tag, count: 64) else { return true }
        return StickerAssetStore.digest(response.body) == tag
    }
}
