import Foundation

// MARK: - La table des combinaisons, publiée (#22858)
//
// Le catalogue web publie ses combinaisons dans un petit fichier,
// `/stickers/catalogue/combinations.json`, tiré de `core.json` : un client qui
// LIT une conversation n'a pas à charger deux mille stickers pour savoir que
// deux d'entre eux se réunissent.

/// Le fichier des combinaisons, tel qu'il est publié.
public enum StickerCombinationIndex {
    public static let path = "/stickers/catalogue/combinations.json"
    public static let version = 1

    private struct File: Decodable {
        let version: Int
        let combinations: [StickerCombination]
    }

    /// Les combinaisons déclarées, dans l'ordre du fichier. `nil` pour un
    /// fichier illisible ou d'une version que ce binaire ne connaît pas : la
    /// copie précédente reste alors en place.
    public static func combinations(in data: Data) -> [StickerCombination]? {
        guard let file = try? JSONDecoder().decode(File.self, from: data), file.version == version else { return nil }
        return file.combinations
    }
}

/// Ce qui va chercher le fichier des combinaisons sur le réseau.
public protocol StickerCombinationFetching: Sendable {
    func fetchCombinations() async throws -> Data
}

/// Un fichier statique de l'application web : public, sans jeton. Une session
/// SANS cache : c'est le magasin qui garde et qui revalide.
public struct StickerCombinationHTTPFetcher: StickerCombinationFetching {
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

    public func fetchCombinations() async throws -> Data {
        guard let url = URL(string: origin() + StickerCombinationIndex.path) else { throw URLError(.badURL) }
        let (data, response) = try await session.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }
}

public protocol StickerCombinationStoreProviding: Sendable {
    /// La table gardée sur l'appareil, lue SANS attendre : vide tant qu'aucune
    /// copie n'existe. Ne touche jamais le réseau.
    func storedTable() -> StickerCombinationTable
    /// Relit la table sur le réseau si sa copie a vieilli, et la rend. `nil`
    /// quand rien n'était à relire, ou que rien de lisible n'a répondu.
    func revalidated() async -> StickerCombinationTable?
}

/// **La table des combinaisons de stickers, sur l'appareil.**
///
/// La copie du disque répond tout de suite : une conversation s'ouvre avec ses
/// fusions déjà en place, sans attendre le réseau. Elle se relit en
/// arrière-plan passé `lifetime` ; tant qu'aucune copie n'existe, la relecture
/// se retente plus tôt (`coldRetryFloor`). Deux relectures simultanées
/// partagent une seule requête.
///
/// `Caches/meeshy-sticker-combinations` : un dossier à lui, que le ménage du
/// magasin des films ne visite pas.
public actor StickerCombinationStore: StickerCombinationStoreProviding {
    public static let shared = StickerCombinationStore()

    public static let lifetime: TimeInterval = 6 * 3600
    public static let retryFloor: TimeInterval = 600
    public static let coldRetryFloor: TimeInterval = 30
    static let fileName = "combinations.json"
    static let maxBytes = 1024 * 1024

    private let directory: URL
    private let fetcher: any StickerCombinationFetching
    private let now: @Sendable () -> Date

    private var lastAttempt: Date?
    private var refreshing: Task<StickerCombinationTable?, Never>?

    public init(
        directory: URL = StickerCombinationStore.defaultDirectory,
        fetcher: any StickerCombinationFetching = StickerCombinationHTTPFetcher(),
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.directory = directory
        self.fetcher = fetcher
        self.now = now
    }

    public static var defaultDirectory: URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return caches.appendingPathComponent("meeshy-sticker-combinations", isDirectory: true)
    }

    private nonisolated var fileURL: URL {
        directory.appendingPathComponent(Self.fileName)
    }

    public nonisolated func storedTable() -> StickerCombinationTable {
        guard let data = try? Data(contentsOf: fileURL),
              let declared = StickerCombinationIndex.combinations(in: data) else { return .empty }
        return StickerCombinationTable(declared)
    }

    public func revalidated() async -> StickerCombinationTable? {
        if let refreshing { return await refreshing.value }
        guard isDue() else { return nil }
        lastAttempt = now()
        let task = Task { await self.load() }
        refreshing = task
        let table = await task.value
        refreshing = nil
        return table
    }

    /// La copie est à relire quand elle a vieilli, ou qu'elle manque, et que la
    /// dernière tentative est assez ancienne.
    private func isDue() -> Bool {
        let copyDate = (try? fileURL.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        guard let copyDate else { return age(of: lastAttempt) >= Self.coldRetryFloor }
        return age(of: copyDate) >= Self.lifetime && age(of: lastAttempt) >= Self.retryFloor
    }

    private func load() async -> StickerCombinationTable? {
        guard let data = try? await fetcher.fetchCombinations(),
              data.count <= Self.maxBytes,
              let declared = StickerCombinationIndex.combinations(in: data) else { return nil }
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        if (try? data.write(to: fileURL, options: .atomic)) != nil {
            // La date de la copie est celle de SA lecture, par l'horloge du magasin.
            try? FileManager.default.setAttributes([.modificationDate: now()], ofItemAtPath: fileURL.path)
        }
        return StickerCombinationTable(declared)
    }

    /// L'âge d'un instant ; ce qui n'a jamais eu lieu est infiniment ancien.
    private func age(of date: Date?) -> TimeInterval {
        guard let date else { return .infinity }
        return now().timeIntervalSince(date)
    }
}
