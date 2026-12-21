import Foundation

// MARK: - Les Instants du catalogue, sur l'appareil (#23591)

/// Ce qui va chercher l'index des Instants et leurs polices sur le réseau.
public protocol StickerCatalogueInstantFetching: Sendable {
    func fetch(_ path: String) async throws -> Data
}

/// Des fichiers statiques de l'application web : publics, sans jeton, sans `URLCache`.
public struct StickerCatalogueInstantHTTPFetcher: StickerCatalogueInstantFetching {
    private let session: URLSession
    private let origin: @Sendable () -> String

    public init(origin: @escaping @Sendable () -> String = { MeeshyConfig.shared.webOrigin }) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 30
        self.session = URLSession(configuration: configuration)
        self.origin = origin
    }

    public func fetch(_ path: String) async throws -> Data {
        guard let url = URL(string: origin() + path) else { throw URLError(.badURL) }
        let (data, response) = try await session.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }
}

public protocol StickerCatalogueInstantProviding: Sendable {
    /// L'index des Instants : la copie de l'appareil d'abord, le réseau sinon.
    func instantIndex() async -> StickerCatalogueInstantIndex?
    /// Les octets d'une police de l'index, gardés sur l'appareil.
    func fontData(_ font: StickerCatalogueInstantFont) async -> Data?
}

/// **Les Instants du catalogue, sur l'appareil.**
///
/// - L'index se lit une fois du disque puis reste en mémoire ; passé
///   `lifetime`, il se relit en arrière-plan sans faire attendre l'écran.
/// - Une police se télécharge une fois et se garde sous son nom de fichier :
///   les fichiers sont publiés intacts et ne changent pas de contenu sous un
///   même nom.
/// - Un échec ne se retente pas avant `coldRetryFloor` ; deux demandes
///   simultanées partagent une seule requête.
///
/// `Caches/meeshy-sticker-instants` : tout s'y retélécharge.
public actor StickerCatalogueInstantStore: StickerCatalogueInstantProviding {
    public static let shared = StickerCatalogueInstantStore()

    public static let lifetime: TimeInterval = 6 * 3600
    public static let retryFloor: TimeInterval = 600
    public static let coldRetryFloor: TimeInterval = 30
    static let maxIndexBytes = 2 * 1024 * 1024
    static let maxFontBytes = 2 * 1024 * 1024
    static let indexFileName = "instants-lignes.json"

    private let directory: URL
    private let fetcher: any StickerCatalogueInstantFetching
    private let now: @Sendable () -> Date

    private var index: StickerCatalogueInstantIndex?
    private var indexDate: Date?
    private var primed = false
    private var attempts: [String: Date] = [:]
    private var downloads: [String: Task<Data?, Never>] = [:]
    private var indexDownload: Task<StickerCatalogueInstantIndex?, Never>?

    public init(
        directory: URL = StickerCatalogueInstantStore.defaultDirectory,
        fetcher: any StickerCatalogueInstantFetching = StickerCatalogueInstantHTTPFetcher(),
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.directory = directory
        self.fetcher = fetcher
        self.now = now
    }

    public static var defaultDirectory: URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return caches.appendingPathComponent("meeshy-sticker-instants", isDirectory: true)
    }

    public func instantIndex() async -> StickerCatalogueInstantIndex? {
        primeFromDisk()
        if let index {
            if age(of: indexDate) >= Self.lifetime, age(of: attempts[Self.indexFileName]) >= Self.retryFloor {
                attempts[Self.indexFileName] = now()
                Task { _ = await self.downloadIndex() }
            }
            return index
        }
        guard age(of: attempts[Self.indexFileName]) >= Self.coldRetryFloor else { return nil }
        attempts[Self.indexFileName] = now()
        return await downloadIndex()
    }

    public func fontData(_ font: StickerCatalogueInstantFont) async -> Data? {
        guard let name = font.fileName, let path = font.path else { return nil }
        let url = directory.appendingPathComponent(name)
        if let copy = try? Data(contentsOf: url), !copy.isEmpty { return copy }
        if let running = downloads[name] { return await running.value }
        guard age(of: attempts[name]) >= Self.coldRetryFloor else { return nil }
        attempts[name] = now()
        let fetcher = self.fetcher
        let task = Task<Data?, Never> {
            guard let data = try? await fetcher.fetch(path), !data.isEmpty, data.count <= Self.maxFontBytes else { return nil }
            return data
        }
        downloads[name] = task
        let data = await task.value
        downloads[name] = nil
        if let data { write(data, to: url) }
        return data
    }

    // MARK: - L'index

    private func downloadIndex() async -> StickerCatalogueInstantIndex? {
        if let indexDownload { return await indexDownload.value }
        let task = Task { await self.fetchIndex() }
        indexDownload = task
        let fresh = await task.value
        indexDownload = nil
        return fresh
    }

    private func fetchIndex() async -> StickerCatalogueInstantIndex? {
        guard let data = try? await fetcher.fetch(StickerCatalogueInstant.path),
              data.count <= Self.maxIndexBytes,
              let fresh = StickerCatalogueInstantIndex(data: data) else { return index }
        let loaded = now()
        index = fresh
        indexDate = loaded
        let url = directory.appendingPathComponent(Self.indexFileName)
        if write(data, to: url) {
            // La date de la copie est celle de SA lecture, par l'horloge du magasin.
            try? FileManager.default.setAttributes([.modificationDate: loaded], ofItemAtPath: url.path)
        }
        return fresh
    }

    private func primeFromDisk() {
        guard !primed else { return }
        primed = true
        let url = directory.appendingPathComponent(Self.indexFileName)
        guard let data = try? Data(contentsOf: url), let stored = StickerCatalogueInstantIndex(data: data) else { return }
        index = stored
        indexDate = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        attempts[Self.indexFileName] = indexDate
    }

    @discardableResult
    private func write(_ data: Data, to url: URL) -> Bool {
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        return (try? data.write(to: url, options: .atomic)) != nil
    }

    private func age(of date: Date?) -> TimeInterval {
        guard let date else { return .infinity }
        return now().timeIntervalSince(date)
    }
}
