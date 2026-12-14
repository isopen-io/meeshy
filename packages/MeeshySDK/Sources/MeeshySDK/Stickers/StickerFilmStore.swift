import CryptoKit
import Foundation

// MARK: - Le magasin des films de stickers (#22856)

/// Ce qui va chercher l'index et les films sur le réseau.
public protocol StickerFilmFetching: Sendable {
    func fetchIndex() async throws -> Data
    func fetchFilm(_ film: StickerFilmRef) async throws -> Data
}

/// Les films sont des fichiers statiques de l'application web : publics, sans
/// jeton. Une session SANS cache : c'est le magasin qui garde et qui revalide,
/// jamais `URLCache`.
public struct StickerFilmHTTPFetcher: StickerFilmFetching {
    private let session: URLSession
    private let origin: @Sendable () -> String
    private let shelf: StickerFilmShelf

    public init(
        origin: @escaping @Sendable () -> String = { MeeshyConfig.shared.webOrigin },
        shelf: StickerFilmShelf = .catalogue
    ) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 30
        self.session = URLSession(configuration: configuration)
        self.origin = origin
        self.shelf = shelf
    }

    public func fetchIndex() async throws -> Data {
        try await get(shelf.indexPath)
    }

    public func fetchFilm(_ film: StickerFilmRef) async throws -> Data {
        try await get(film.path)
    }

    private func get(_ path: String) async throws -> Data {
        guard let url = URL(string: origin() + path) else { throw URLError(.badURL) }
        let (data, response) = try await session.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }
}

/// Un film prêt à être joué : son fichier sur l'appareil, et où il boucle.
public struct StickerFilmFile: Sendable, Equatable {
    public let url: URL
    public let loopFrom: Int
    public let framesPerSecond: Double

    public init(url: URL, loopFrom: Int, framesPerSecond: Double) {
        self.url = url
        self.loopFrom = loopFrom
        self.framesPerSecond = framesPerSecond
    }
}

public protocol StickerFilmStoreProviding: Sendable {
    /// Le film du sticker que ce `templateId` désigne : du disque s'il y est
    /// intact, sinon téléchargé, vérifié puis gardé. `nil` quand le sticker
    /// n'a pas de film, n'est pas du catalogue, ou que rien ne répond —
    /// l'appelant garde alors l'image qu'il montre déjà. Ne jette jamais.
    func film(forTemplateId templateId: String?) async -> StickerFilmFile?

    /// Le même, tel que CE lecteur le voit : un sticker écrit se joue dans la
    /// première langue de son prisme où il est dessiné (#22995).
    func film(forTemplateId templateId: String?, readerLanguages: [String]) async -> StickerFilmFile?
}

public extension StickerFilmStoreProviding {
    func film(forTemplateId templateId: String?, readerLanguages: [String]) async -> StickerFilmFile? {
        await film(forTemplateId: templateId)
    }
}

/// Ce qui dit QUELS stickers ont un film — une feuille n'offre que ceux-là.
public protocol StickerFilmIndexProviding: Sendable {
    /// L'index des films : la copie de l'appareil d'abord, relue quand elle a
    /// vieilli. `nil` tant que rien n'a jamais répondu. Ne jette jamais.
    func filmIndex() async -> StickerFilmIndex?
}

/// **Les films des stickers du catalogue, sur l'appareil, vérifiés.**
///
/// - L'INDEX se sert de sa copie d'abord : la copie du disque répond sans
///   attendre le réseau, et se relit en arrière-plan passé `indexLifetime`.
///   Un sticker absent d'une copie relue il y a plus de `retryFloor` déclenche
///   UNE relecture — le catalogue a pu grandir depuis. Tant qu'aucune copie
///   n'existe, la relecture se retente plus tôt (`coldRetryFloor`).
/// - Un FILM se nomme par son empreinte : il ne change jamais, donc il ne se
///   revalide jamais. Ses octets sont vérifiés avant d'être écrits, et relus
///   vérifiés ; un fichier altéré s'efface et se retélécharge.
/// - Deux demandes simultanées du même film partagent une seule requête, et
///   un échec ne se retente pas avant `filmRetryFloor` : une bulle qui
///   repasse à l'écran ne martèle pas le réseau.
///
/// - Le DOSSIER a un plafond (`ceiling`) : au-delà, les films sortent du
///   moins récemment vu au plus récent, sauf ceux que l'hôte épingle. Tant
///   que l'hôte n'a pas dit ce qu'il épingle, rien ne sort : un favori ne se
///   perd pas à une course au lancement. Un film sorti se retélécharge à la
///   vue suivante.
///
/// `Caches/meeshy-sticker-films` : tout s'y retélécharge, et le système peut
/// le reprendre quand la place manque.
public actor StickerFilmStore: StickerFilmStoreProviding, StickerFilmIndexProviding {
    public static let shared = StickerFilmStore()
    /// Les films SANS donnée des Instants du catalogue (#23590), dans leur
    /// propre dossier : chaque magasin efface ce que SON index n'annonce plus.
    public static let instants = StickerFilmStore(
        directory: StickerFilmStore.directory(named: "meeshy-sticker-films-instants"),
        fetcher: StickerFilmHTTPFetcher(shelf: .instants),
        ceiling: StickerFilmCeiling(bytes: 12 * 1024 * 1024),
        shelf: .instants
    )

    public static let indexLifetime: TimeInterval = 6 * 3600
    public static let retryFloor: TimeInterval = 600
    public static let coldRetryFloor: TimeInterval = 30
    public static let filmRetryFloor: TimeInterval = 60
    static let maxIndexBytes = 4 * 1024 * 1024
    static let maxFilmBytes = 1024 * 1024
    /// Ce que le dossier des films du catalogue peut peser.
    public static let ceiling = StickerFilmCeiling(bytes: 40 * 1024 * 1024)

    private let directory: URL
    private let shelf: StickerFilmShelf
    private let fetcher: any StickerFilmFetching
    private let now: @Sendable () -> Date
    private var ledger: StickerFilmLedger
    private var pinning: (any StickerFilmPinning)?

    private var index: StickerFilmIndex?
    private var indexDate: Date?
    private var lastIndexAttempt: Date?
    private var primed = false
    private var refreshing: Task<Bool, Never>?
    private var downloads: [String: Task<Data?, Never>] = [:]
    private var failures: [String: Date] = [:]
    private var intact: Set<String> = []
    private var preparedDirectory = false

    public init(
        directory: URL = StickerFilmStore.defaultDirectory,
        fetcher: any StickerFilmFetching = StickerFilmHTTPFetcher(),
        ceiling: StickerFilmCeiling = StickerFilmStore.ceiling,
        pinning: (any StickerFilmPinning)? = nil,
        shelf: StickerFilmShelf = .catalogue,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.directory = directory
        self.shelf = shelf
        self.fetcher = fetcher
        self.ledger = StickerFilmLedger(directory: directory, ceiling: ceiling)
        self.pinning = pinning
        self.now = now
    }

    public static var defaultDirectory: URL { directory(named: "meeshy-sticker-films") }

    static func directory(named name: String) -> URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return caches.appendingPathComponent(name, isDirectory: true)
    }

    public func film(forTemplateId templateId: String?) async -> StickerFilmFile? {
        await film(forTemplateId: templateId, readerLanguages: [])
    }

    public func film(forTemplateId templateId: String?, readerLanguages: [String]) async -> StickerFilmFile? {
        guard let template = StickerCatalogueTemplate(templateId: templateId),
              let announced = await reference(for: template, readerLanguages: readerLanguages) else { return nil }
        if let file = await file(for: announced) { return file }
        // Le film a pu être retourné depuis la copie de l'index : elle se relit
        // une fois, et seul un film annoncé sous une AUTRE empreinte se retente.
        guard await refreshIfDue(),
              let fresh = index?.film(for: template, readerLanguages: readerLanguages), fresh != announced else { return nil }
        return await file(for: fresh)
    }

    public func filmIndex() async -> StickerFilmIndex? {
        primeFromDisk()
        guard let known = index else {
            _ = await refreshIfDue()
            return index
        }
        revalidateIfStale()
        return known
    }

    /// L'hôte dit ce qui ne sort jamais du dossier : les stickers que
    /// quelqu'un aime ou vient d'envoyer.
    public func keep(pinnedBy pinning: any StickerFilmPinning) {
        self.pinning = pinning
    }

    /// Relit l'index sur le réseau ; deux appels simultanés partagent la même
    /// requête. `true` quand une copie lisible est arrivée.
    @discardableResult
    public func refresh() async -> Bool {
        if let refreshing { return await refreshing.value }
        lastIndexAttempt = now()
        let task = Task { await self.loadIndex() }
        refreshing = task
        let adopted = await task.value
        refreshing = nil
        return adopted
    }

    // MARK: - L'index

    private func reference(for template: StickerCatalogueTemplate, readerLanguages: [String]) async -> StickerFilmRef? {
        primeFromDisk()
        if let known = index?.film(for: template, readerLanguages: readerLanguages) {
            revalidateIfStale()
            return known
        }
        guard await refreshIfDue() else { return nil }
        return index?.film(for: template, readerLanguages: readerLanguages)
    }

    /// Une relecture, si la dernière tentative est assez ancienne.
    private func refreshIfDue() async -> Bool {
        if let refreshing { return await refreshing.value }
        let floor = index == nil ? Self.coldRetryFloor : Self.retryFloor
        guard age(of: lastIndexAttempt) >= floor else { return false }
        lastIndexAttempt = now()
        return await refresh()
    }

    /// Une copie qui a vieilli se relit en arrière-plan, pas plus souvent que `retryFloor`.
    private func revalidateIfStale() {
        guard age(of: indexDate) >= Self.indexLifetime, age(of: lastIndexAttempt) >= Self.retryFloor else { return }
        revalidateInBackground()
    }

    private func revalidateInBackground() {
        guard refreshing == nil else { return }
        lastIndexAttempt = now()
        Task { await self.refresh() }
    }

    private func loadIndex() async -> Bool {
        guard let data = try? await fetcher.fetchIndex(),
              data.count <= Self.maxIndexBytes,
              let fresh = StickerFilmIndex(data: data, shelf: shelf) else { return false }
        let loaded = now()
        index = fresh
        indexDate = loaded
        if write(data, name: shelf.indexName) {
            // La date de la copie est celle de SA lecture, par l'horloge du magasin.
            let path = directory.appendingPathComponent(shelf.indexName).path
            try? FileManager.default.setAttributes([.modificationDate: loaded], ofItemAtPath: path)
        }
        prune(keeping: fresh.fileNames)
        return true
    }

    private func primeFromDisk() {
        guard !primed else { return }
        primed = true
        let url = directory.appendingPathComponent(shelf.indexName)
        guard let data = try? Data(contentsOf: url), let stored = StickerFilmIndex(data: data, shelf: shelf) else { return }
        index = stored
        indexDate = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        lastIndexAttempt = indexDate
    }

    /// L'âge d'un instant ; ce qui n'a jamais eu lieu est infiniment ancien.
    private func age(of date: Date?) -> TimeInterval {
        guard let date else { return .infinity }
        return now().timeIntervalSince(date)
    }

    // MARK: - Les films

    private func file(for film: StickerFilmRef) async -> StickerFilmFile? {
        guard let framesPerSecond = index?.framesPerSecond else { return nil }
        let url = directory.appendingPathComponent(film.fileName)
        let ready = StickerFilmFile(url: url, loopFrom: film.loopFrom, framesPerSecond: framesPerSecond)
        if isIntact(url, film) {
            ledger.served(film.fileName, at: now())
            return ready
        }
        guard age(of: failures[film.fileName]) >= Self.filmRetryFloor else { return nil }
        guard let data = await download(film), Self.matches(data, digest: film.digest),
              write(data, name: film.fileName) else {
            failures[film.fileName] = now()
            return nil
        }
        failures[film.fileName] = nil
        intact.insert(film.fileName)
        ledger.wrote(film.fileName, bytes: data.count, at: now())
        await relieve(sparing: film.fileName)
        return ready
    }

    /// Ramène le dossier sous son plafond. Ne sortent ni les films que l'hôte
    /// épingle, ni celui qu'on vient d'écrire, ni ceux qu'un téléchargement
    /// écrit en ce moment.
    private func relieve(sparing written: String) async {
        guard let pinning, ledger.isOverCeiling() else { return }
        let templates = await pinning.pinnedTemplateIds()
        let announced = index
        let pinned = templates
            .compactMap { StickerCatalogueTemplate(templateId: $0) }
            .reduce(into: Set<String>()) { names, template in
                names.formUnion(announced?.fileNames(for: template) ?? [])
            }
        let leaving = ledger.relieve(keeping: pinned.union(downloads.keys).union([written]))
        intact.subtract(leaving)
    }

    private func isIntact(_ url: URL, _ film: StickerFilmRef) -> Bool {
        if intact.contains(film.fileName), FileManager.default.fileExists(atPath: url.path) { return true }
        intact.remove(film.fileName)
        guard let data = try? Data(contentsOf: url) else { return false }
        guard Self.matches(data, digest: film.digest) else {
            try? FileManager.default.removeItem(at: url)
            ledger.removed(film.fileName)
            return false
        }
        intact.insert(film.fileName)
        return true
    }

    private func download(_ film: StickerFilmRef) async -> Data? {
        if let running = downloads[film.fileName] { return await running.value }
        let fetcher = self.fetcher
        let task = Task<Data?, Never> { try? await fetcher.fetchFilm(film) }
        downloads[film.fileName] = task
        let data = await task.value
        downloads[film.fileName] = nil
        return data
    }

    static func matches(_ data: Data, digest: String) -> Bool {
        guard data.count <= maxFilmBytes, StickerFilmIndex.isDigest(digest) else { return false }
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined().hasPrefix(digest)
    }

    // MARK: - Le disque

    @discardableResult
    private func write(_ data: Data, name: String) -> Bool {
        prepareDirectory()
        return (try? data.write(to: directory.appendingPathComponent(name), options: .atomic)) != nil
    }

    private func prepareDirectory() {
        guard !preparedDirectory else { return }
        preparedDirectory = true
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    /// Efface les films que l'index n'annonce plus, sauf ceux qu'un
    /// téléchargement écrit en ce moment.
    private func prune(keeping names: Set<String>) {
        let stored = (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []
        let stale = stored.filter { $0.hasSuffix(".lottie") && !names.contains($0) && downloads[$0] == nil }
        stale.forEach { name in
            try? FileManager.default.removeItem(at: directory.appendingPathComponent(name))
            intact.remove(name)
            ledger.removed(name)
        }
    }
}
