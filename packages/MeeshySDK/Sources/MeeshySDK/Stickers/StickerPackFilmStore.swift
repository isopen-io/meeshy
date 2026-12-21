import CryptoKit
import Foundation

// MARK: - Les films des stickers de packs de créateurs (#22862)

/// Ce qui va chercher le film d'un sticker de pack sur le réseau.
public protocol StickerPackFilmFetching: Sendable {
    func fetchFilm(_ film: StickerPackItemFilm) async throws -> Data
}

/// Le film d'un pack PUBLIÉ se lit dans le magasin adressé
/// (`GET /api/v1/pack-assets/<sha16>.lottie`) : public, sans jeton, immuable.
/// Avant la publication, un film n'y a pas d'adresse : il ne se lit pas ici,
/// et le sticker reste son image. Une session SANS cache : c'est le magasin
/// qui garde.
public struct StickerPackFilmHTTPFetcher: StickerPackFilmFetching {
    private let session: URLSession

    public init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 30
        self.session = URLSession(configuration: configuration)
    }

    public func fetchFilm(_ film: StickerPackItemFilm) async throws -> Data {
        guard let url = Self.url(of: film) else { throw URLError(.badURL) }
        let (data, response) = try await session.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }

    /// L'adresse du film dans le magasin adressé, ou `nil` tant qu'elle n'est pas annoncée.
    static func url(of film: StickerPackItemFilm) -> URL? {
        guard let src = film.src else { return nil }
        return URL(string: PackAssetsEndpoint.byFile(file: src).absoluteURLString)
    }
}

public protocol StickerPackFilmFileProviding: Sendable {
    /// Le fichier de ce film : du disque s'il y est intact, sinon téléchargé,
    /// vérifié puis gardé. `nil` quand rien ne répond ou que les octets ne sont
    /// pas ceux que l'empreinte engage. Ne jette jamais.
    func file(for film: StickerPackItemFilm) async -> StickerFilmFile?
}

/// **Les films des stickers de packs de créateurs, sur l'appareil, vérifiés.**
///
/// Un sticker de pack voyage sous `pack.<slug>.<clé>` avec son image. Son film,
/// s'il en a un, est annoncé par son pack : ce magasin sait le retrouver, le
/// télécharger une fois, vérifier son empreinte ENTIÈRE et le garder.
///
/// - QUEL film : d'abord ce qu'on lui a déjà dit (`note`, depuis une étagère de
///   packs installés ou la table des combinaisons), sinon le détail du pack, lu
///   une fois par pack et gardé `packLifetime`. Un pack qui ne répond pas ne se
///   redemande pas avant `packRetryFloor` : une bulle qui repasse à l'écran ne
///   martèle pas le réseau.
/// - LE FICHIER : nommé par son empreinte, il ne change jamais, donc ne se
///   revalide jamais. Ses octets sont vérifiés avant d'être écrits, et relus
///   vérifiés ; un fichier altéré s'efface et se retélécharge.
///
/// - LE DOSSIER a un plafond (`ceiling`) : au-delà, les films sortent du moins
///   récemment vu au plus récent, et un film sorti se retélécharge à la vue
///   suivante.
///
/// `Caches/meeshy-sticker-pack-films` : tout s'y retélécharge, et le système
/// peut le reprendre quand la place manque.
public actor StickerPackFilmStore: StickerFilmStoreProviding, StickerPackFilmFileProviding {
    public static let shared = StickerPackFilmStore()

    public static let packLifetime: TimeInterval = 6 * 3600
    public static let packRetryFloor: TimeInterval = 600
    public static let filmRetryFloor: TimeInterval = 60
    /// La cadence que la loi du format impose au film d'un créateur.
    public static let framesPerSecond: Double = 30
    /// Quatre fois la borne d'un film de créateur (`CREATOR_STICKER_FILM_BOUNDS`).
    static let maxFilmBytes = 256 * 1024
    /// Au-delà, les refus gardés s'oublient : un fil hostile ne fait pas grossir la mémoire.
    static let maxRememberedFailures = 256
    /// Ce que le dossier des films de créateurs peut peser.
    public static let ceiling = StickerFilmCeiling(bytes: 10 * 1024 * 1024)

    private struct PackFilms {
        let films: [String: StickerPackItemFilm]
        let readAt: Date
    }

    private let directory: URL
    private let fetcher: any StickerPackFilmFetching
    private let detail: @Sendable @concurrent (String) async throws -> StickerPack
    private let now: @Sendable () -> Date
    private var ledger: StickerFilmLedger

    private var noted: [String: StickerPackItemFilm] = [:]
    private var packs: [String: PackFilms] = [:]
    private var packReads: [String: Task<[String: StickerPackItemFilm]?, Never>] = [:]
    private var packFailures: [String: Date] = [:]
    private var downloads: [String: Task<Data?, Never>] = [:]
    private var failures: [String: Date] = [:]
    private var intact: Set<String> = []
    private var preparedDirectory = false

    public init(
        directory: URL = StickerPackFilmStore.defaultDirectory,
        fetcher: any StickerPackFilmFetching = StickerPackFilmHTTPFetcher(),
        detail: @escaping @Sendable @concurrent (String) async throws -> StickerPack = { slug in
            try await StickerPackService.shared.detail(slug: slug)
        },
        ceiling: StickerFilmCeiling = StickerPackFilmStore.ceiling,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.directory = directory
        self.fetcher = fetcher
        self.detail = detail
        self.ledger = StickerFilmLedger(directory: directory, ceiling: ceiling)
        self.now = now
    }

    public static var defaultDirectory: URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return caches.appendingPathComponent("meeshy-sticker-pack-films", isDirectory: true)
    }

    // MARK: - Ce qu'on sait déjà

    /// Le film d'UN sticker, appris ailleurs : la table des combinaisons sert
    /// le sticker entier d'une fusion avec son film.
    public func note(film: StickerPackItemFilm, forTemplateId templateId: String) {
        guard StickerPackTemplateID.parse(templateId) != nil else { return }
        noted[templateId] = film
    }

    /// Un pack DÉTAILLÉ, appris ailleurs (l'étagère des packs installés) : ses
    /// films sont connus sans rien demander, et l'absence de film aussi.
    public func note(pack: StickerPack) {
        guard !pack.items.isEmpty else { return }
        packs[pack.slug] = PackFilms(films: Self.films(of: pack), readAt: now())
        packFailures[pack.slug] = nil
    }

    // MARK: - Le film d'un sticker

    public func film(forTemplateId templateId: String?) async -> StickerFilmFile? {
        guard let templateId, let named = StickerPackTemplateID.parse(templateId),
              BuiltinStickerPack(slug: named.slug) == nil,
              let film = await announced(templateId: templateId, slug: named.slug, key: named.key) else { return nil }
        return await file(for: film)
    }

    private func announced(templateId: String, slug: String, key: String) async -> StickerPackItemFilm? {
        if let film = noted[templateId] { return film }
        if let pack = packs[slug], age(of: pack.readAt) < Self.packLifetime { return pack.films[key] }
        guard let films = await readPack(slug) else { return packs[slug]?.films[key] }
        return films[key]
    }

    /// Le détail du pack, une fois ; deux demandes simultanées partagent la
    /// même requête, et un refus ne se retente pas avant `packRetryFloor`.
    private func readPack(_ slug: String) async -> [String: StickerPackItemFilm]? {
        if let running = packReads[slug] { return await running.value }
        guard age(of: packFailures[slug]) >= Self.packRetryFloor else { return nil }
        let detail = self.detail
        let task = Task<[String: StickerPackItemFilm]?, Never> {
            guard let pack = try? await detail(slug) else { return nil }
            return Self.films(of: pack)
        }
        packReads[slug] = task
        let films = await task.value
        packReads[slug] = nil
        guard let films else {
            if packFailures.count >= Self.maxRememberedFailures { packFailures.removeAll() }
            packFailures[slug] = now()
            return nil
        }
        packFailures[slug] = nil
        packs[slug] = PackFilms(films: films, readAt: now())
        return films
    }

    static func films(of pack: StickerPack) -> [String: StickerPackItemFilm] {
        pack.items.reduce(into: [:]) { films, item in
            guard let film = item.film else { return }
            films[item.key] = film
        }
    }

    // MARK: - Le fichier d'un film

    public func file(for film: StickerPackItemFilm) async -> StickerFilmFile? {
        guard film.bytes <= Self.maxFilmBytes else { return nil }
        let url = directory.appendingPathComponent(film.fileName)
        let ready = StickerFilmFile(url: url, loopFrom: film.loopFrom, framesPerSecond: Self.framesPerSecond)
        if isIntact(url, film) {
            ledger.served(film.fileName, at: now())
            return ready
        }
        guard age(of: failures[film.fileName]) >= Self.filmRetryFloor else { return nil }
        guard let data = await download(film), Self.matches(data, film), write(data, name: film.fileName) else {
            if failures.count >= Self.maxRememberedFailures { failures.removeAll() }
            failures[film.fileName] = now()
            return nil
        }
        failures[film.fileName] = nil
        intact.insert(film.fileName)
        ledger.wrote(film.fileName, bytes: data.count, at: now())
        relieve(sparing: film.fileName)
        return ready
    }

    /// Ramène le dossier sous son plafond. Ne sortent ni le film qu'on vient
    /// d'écrire, ni ceux qu'un téléchargement écrit en ce moment.
    private func relieve(sparing written: String) {
        guard ledger.isOverCeiling() else { return }
        let leaving = ledger.relieve(keeping: Set(downloads.keys).union([written]))
        intact.subtract(leaving)
    }

    private func isIntact(_ url: URL, _ film: StickerPackItemFilm) -> Bool {
        if intact.contains(film.fileName), FileManager.default.fileExists(atPath: url.path) { return true }
        intact.remove(film.fileName)
        guard let data = try? Data(contentsOf: url) else { return false }
        guard Self.matches(data, film) else {
            try? FileManager.default.removeItem(at: url)
            ledger.removed(film.fileName)
            return false
        }
        intact.insert(film.fileName)
        return true
    }

    private func download(_ film: StickerPackItemFilm) async -> Data? {
        if let running = downloads[film.fileName] { return await running.value }
        let fetcher = self.fetcher
        let task = Task<Data?, Never> { try? await fetcher.fetchFilm(film) }
        downloads[film.fileName] = task
        let data = await task.value
        downloads[film.fileName] = nil
        return data
    }

    /// Les octets sont ceux que le film annonce : son empreinte entière.
    static func matches(_ data: Data, _ film: StickerPackItemFilm) -> Bool {
        guard data.count <= maxFilmBytes else { return false }
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() == film.sha256
    }

    // MARK: - Le disque

    private func write(_ data: Data, name: String) -> Bool {
        prepareDirectory()
        return (try? data.write(to: directory.appendingPathComponent(name), options: .atomic)) != nil
    }

    private func prepareDirectory() {
        guard !preparedDirectory else { return }
        preparedDirectory = true
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    /// L'âge d'un instant ; ce qui n'a jamais eu lieu est infiniment ancien.
    private func age(of date: Date?) -> TimeInterval {
        guard let date else { return .infinity }
        return now().timeIntervalSince(date)
    }
}

/// **Le film d'un sticker, d'où qu'il vienne** (#22862) : un sticker du
/// catalogue (`cat.…`) au magasin des films du catalogue, un sticker de pack de
/// créateur (`pack.…`) à celui des packs. Qui dessine un sticker demande ici,
/// sans savoir lequel des deux répond.
public struct StickerFilmSources: StickerFilmStoreProviding {
    public static let shared = StickerFilmSources()

    private let catalogue: any StickerFilmStoreProviding
    private let packs: any StickerFilmStoreProviding

    public init(
        catalogue: any StickerFilmStoreProviding = StickerFilmStore.shared,
        packs: any StickerFilmStoreProviding = StickerPackFilmStore.shared
    ) {
        self.catalogue = catalogue
        self.packs = packs
    }

    public func film(forTemplateId templateId: String?) async -> StickerFilmFile? {
        await film(forTemplateId: templateId, readerLanguages: [])
    }

    /// Les langues du lecteur suivent jusqu'au magasin qui répond : un sticker
    /// écrit du catalogue se joue dans la sienne (#22995), et un sticker de
    /// pack n'a qu'un film.
    public func film(forTemplateId templateId: String?, readerLanguages: [String]) async -> StickerFilmFile? {
        if StickerPackTemplateID.parse(templateId) != nil {
            return await packs.film(forTemplateId: templateId, readerLanguages: readerLanguages)
        }
        return await catalogue.film(forTemplateId: templateId, readerLanguages: readerLanguages)
    }
}
