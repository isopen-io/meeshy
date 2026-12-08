import Foundation

// MARK: - Le catalogue des stickers, sur l'appareil (#22810)

/// Ce qui va chercher un document du catalogue sur le réseau : `core`, ou le
/// code d'une langue.
public protocol StickerCatalogueFetching: Sendable {
    func fetchDocument(_ name: String) async throws -> Data
}

/// Des fichiers statiques de l'application web : publics, sans jeton. Une
/// session SANS cache : c'est le magasin qui garde et qui revalide.
public struct StickerCatalogueHTTPFetcher: StickerCatalogueFetching {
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

    public func fetchDocument(_ name: String) async throws -> Data {
        guard let url = URL(string: origin() + StickerCatalogueStore.path(of: name)) else { throw URLError(.badURL) }
        let (data, response) = try await session.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }
}

public protocol StickerCatalogueStoreProviding: Sendable {
    /// Le catalogue pour ces langues, dans leur ordre : la copie de l'appareil
    /// d'abord, le réseau pour ce qui manque. `nil` quand une pièce manque et
    /// que rien de lisible ne répond. Ne jette jamais.
    func catalogue(languages: [String]) async -> StickerCatalogue?
    /// L'index de recherche bâti sur ce catalogue, hors du fil principal.
    func searchIndex(languages: [String]) async -> StickerSearchIndex?
}

/// **Le catalogue des stickers Meeshy, sur l'appareil.**
///
/// - Chaque document (`core`, puis un par langue) a sa copie. Une copie
///   lisible répond tout de suite ; passé `lifetime`, elle se relit en
///   arrière-plan pour la prochaine ouverture, sans faire attendre celle-ci.
/// - Un document qui manque se télécharge ; les documents manquants partent
///   ensemble. Un échec ne se retente pas avant `coldRetryFloor`.
/// - Un document illisible, d'une version inconnue ou d'une autre langue que
///   celle demandée ne s'écrit pas : la copie précédente reste.
/// - Deux demandes simultanées du même document partagent une seule requête.
///
/// `Caches/meeshy-sticker-catalogue` : tout s'y retélécharge.
public actor StickerCatalogueStore: StickerCatalogueStoreProviding {
    public static let shared = StickerCatalogueStore()

    public static let lifetime: TimeInterval = 6 * 3600
    public static let retryFloor: TimeInterval = 600
    public static let coldRetryFloor: TimeInterval = 30
    static let maxBytes = 4 * 1024 * 1024

    private enum Piece: Sendable {
        case core(StickerCatalogueCore)
        case language(StickerCatalogueLanguageDocument)
    }

    private let directory: URL
    private let fetcher: any StickerCatalogueFetching
    private let now: @Sendable () -> Date

    private var attempts: [String: Date] = [:]
    private var downloads: [String: Task<Piece?, Never>] = [:]
    private var built: (languages: [String], index: StickerSearchIndex)?

    public init(
        directory: URL = StickerCatalogueStore.defaultDirectory,
        fetcher: any StickerCatalogueFetching = StickerCatalogueHTTPFetcher(),
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.directory = directory
        self.fetcher = fetcher
        self.now = now
    }

    public static var defaultDirectory: URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return caches.appendingPathComponent("meeshy-sticker-catalogue", isDirectory: true)
    }

    /// Le chemin d'un document sous l'origine web.
    public static func path(of name: String) -> String {
        "/stickers/catalogue/\(name).json"
    }

    /// Un nom de document devient un segment de chemin : seuls le noyau et les
    /// langues du catalogue y entrent.
    static func isDocument(_ name: String) -> Bool {
        name == StickerCatalogueCore.documentName || StickerCatalogueLanguages.supported.contains(name)
    }

    public func catalogue(languages: [String]) async -> StickerCatalogue? {
        let names = [StickerCatalogueCore.documentName] + languages
        guard names.allSatisfy(Self.isDocument) else { return nil }
        let pieces = await withTaskGroup(of: (String, Piece?).self, returning: [String: Piece].self) { group in
            for name in Set(names) {
                group.addTask { (name, await self.piece(name)) }
            }
            var found: [String: Piece] = [:]
            for await (name, piece) in group {
                if let piece { found[name] = piece }
            }
            return found
        }
        guard case .core(let core)? = pieces[StickerCatalogueCore.documentName] else { return nil }
        let documents = languages.compactMap { name -> StickerCatalogueLanguageDocument? in
            guard case .language(let document)? = pieces[name] else { return nil }
            return document
        }
        guard documents.count == languages.count else { return nil }
        return StickerCatalogue(core: core, documents: documents)
    }

    /// L'index se bâtit ici, sur le fil du magasin, et se garde en mémoire
    /// tant qu'aucune copie n'a changé : rouvrir la feuille ne le rebâtit pas.
    public func searchIndex(languages: [String]) async -> StickerSearchIndex? {
        if let built, built.languages == languages { return built.index }
        guard let catalogue = await catalogue(languages: languages) else { return nil }
        let index = StickerSearchIndex(catalogue: catalogue)
        built = (languages, index)
        return index
    }

    // MARK: - Un document

    private func fileURL(_ name: String) -> URL {
        directory.appendingPathComponent("\(name).json")
    }

    /// La copie si elle se lit, relue en arrière-plan quand elle a vieilli ;
    /// sinon le réseau.
    private func piece(_ name: String) async -> Piece? {
        let url = fileURL(name)
        if let copy = try? Data(contentsOf: url), let piece = Self.piece(in: copy, named: name) {
            if isAged(url), age(of: attempts[name]) >= Self.retryFloor {
                attempts[name] = now()
                Task { _ = await self.downloaded(name) }
            }
            return piece
        }
        if let running = downloads[name] { return await running.value }
        guard age(of: attempts[name]) >= Self.coldRetryFloor else { return nil }
        attempts[name] = now()
        return await downloaded(name)
    }

    private func downloaded(_ name: String) async -> Piece? {
        if let running = downloads[name] { return await running.value }
        let task = Task { await self.fetchAndKeep(name) }
        downloads[name] = task
        let piece = await task.value
        downloads[name] = nil
        return piece
    }

    private func fetchAndKeep(_ name: String) async -> Piece? {
        guard let data = try? await fetcher.fetchDocument(name),
              data.count <= Self.maxBytes,
              let piece = Self.piece(in: data, named: name) else { return nil }
        let url = fileURL(name)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        if (try? data.write(to: url, options: .atomic)) != nil {
            // La date de la copie est celle de SA lecture, par l'horloge du magasin.
            try? FileManager.default.setAttributes([.modificationDate: now()], ofItemAtPath: url.path)
            built = nil
        }
        return piece
    }

    private static func piece(in data: Data, named name: String) -> Piece? {
        if name == StickerCatalogueCore.documentName {
            return StickerCatalogueCore(data: data).map(Piece.core)
        }
        guard let document = StickerCatalogueLanguageDocument(data: data), document.lang == name else { return nil }
        return .language(document)
    }

    private func isAged(_ url: URL) -> Bool {
        let copyDate = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        return age(of: copyDate) >= Self.lifetime
    }

    /// L'âge d'un instant ; ce qui n'a jamais eu lieu est infiniment ancien.
    private func age(of date: Date?) -> TimeInterval {
        guard let date else { return .infinity }
        return now().timeIntervalSince(date)
    }
}
