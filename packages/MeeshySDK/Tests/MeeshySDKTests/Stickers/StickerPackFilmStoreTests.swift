import CryptoKit
import Foundation
import Testing
import os
@testable import MeeshySDK

@Suite("Magasin des films de packs de créateurs — annoncés par le pack, vérifiés par leur empreinte")
struct StickerPackFilmStoreTests {

    // MARK: - Le réseau et l'horloge de l'épreuve

    private actor Server: StickerPackFilmFetching {
        private var films: [String: Data]
        private(set) var filmCalls = 0

        init(films: [String: Data] = [:]) {
            self.films = films
        }

        func fetchFilm(_ film: StickerPackItemFilm) async throws -> Data {
            filmCalls += 1
            guard let data = films[film.sha256] else { throw URLError(.fileDoesNotExist) }
            return data
        }

        func serve(_ sha256: String, _ data: Data?) { films[sha256] = data }
    }

    private actor Shop {
        private var packs: [String: StickerPack]
        private(set) var calls: [String] = []

        init(_ packs: [StickerPack] = []) {
            self.packs = Dictionary(packs.map { ($0.slug, $0) }, uniquingKeysWith: { first, _ in first })
        }

        func detail(_ slug: String) throws -> StickerPack {
            calls.append(slug)
            guard let pack = packs[slug] else { throw URLError(.fileDoesNotExist) }
            return pack
        }

        func publish(_ pack: StickerPack) { packs[pack.slug] = pack }
    }

    private final class Clock: Sendable {
        private let instant = OSAllocatedUnfairLock<Date>(initialState: Date(timeIntervalSince1970: 1_800_000_000))

        var now: Date { instant.withLock { $0 } }
        func advance(_ seconds: TimeInterval) { instant.withLock { $0 = $0.addingTimeInterval(seconds) } }
    }

    private static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private static func film(_ bytes: Data, loopFrom: Int = 0, published: Bool = true) throws -> StickerPackItemFilm {
        let digest = sha256(bytes)
        return try #require(StickerPackItemFilm(
            sha256: digest,
            bytes: bytes.count,
            frames: 90,
            loopFrom: loopFrom,
            fileUrl: "/api/v1/attachments/file/packs/ours/film.lottie",
            src: published ? "\(digest.prefix(16)).lottie" : nil
        ))
    }

    private static func item(_ key: String, film: StickerPackItemFilm? = nil) -> StickerPackItem {
        StickerPackItem(key: key, title: key, emoji: "🐻", kind: .cinematic, mimeType: "image/png",
                        fileUrl: "/api/v1/attachments/file/packs/ours/\(key).png", width: 512, height: 512, film: film)
    }

    private static func pack(_ slug: String = "ours", items: [StickerPackItem]) -> StickerPack {
        StickerPack(slug: slug, name: "Ours", items: items)
    }

    private static func freshDirectory() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("sticker-pack-films-\(UUID().uuidString)")
    }

    private static func store(
        _ server: Server,
        shop: Shop = Shop(),
        directory: URL = freshDirectory(),
        clock: Clock = Clock()
    ) -> StickerPackFilmStore {
        StickerPackFilmStore(directory: directory, fetcher: server, detail: { try await shop.detail($0) }, now: { clock.now })
    }

    private static let calin = Data("le film du câlin des ours".utf8)
    private static let danse = Data("le film de la danse des ours".utf8)

    // MARK: - Le film, lu

    @Test("un film se nomme par son empreinte et ne se lit que bien formé")
    func aFilmIsReadOnlyWellFormed() throws {
        let digest = Self.sha256(Self.calin)

        #expect(try Self.film(Self.calin).fileName == "\(digest.prefix(16)).lottie")
        #expect(StickerPackItemFilm(sha256: "abc", bytes: 10, frames: 90, loopFrom: 0, fileUrl: "/f") == nil)
        #expect(StickerPackItemFilm(sha256: digest, bytes: -1, frames: 90, loopFrom: 0, fileUrl: "/f") == nil)
        #expect(StickerPackItemFilm(sha256: digest, bytes: 10, frames: 0, loopFrom: 0, fileUrl: "/f") == nil)
        #expect(StickerPackItemFilm(sha256: digest, bytes: 10, frames: 90, loopFrom: 90, fileUrl: "/f") == nil)
        #expect(StickerPackItemFilm(sha256: digest, bytes: 10, frames: 90, loopFrom: -1, fileUrl: "/f") == nil)
        #expect(StickerPackItemFilm(sha256: digest, bytes: 10, frames: 90, loopFrom: 0, fileUrl: "/f",
                                    src: "0000000000000000.lottie") == nil)
        #expect(StickerPackItemFilm(sha256: digest, bytes: 10, frames: 90, loopFrom: 0, fileUrl: "") == nil)
    }

    @Test("le film d'un pack publié se lit dans le magasin adressé, celui d'un pack en attente nulle part")
    func onlyAPublishedFilmHasAnAddress() throws {
        let published = try Self.film(Self.calin)
        let pending = try Self.film(Self.calin, published: false)

        let address = try #require(StickerPackFilmHTTPFetcher.url(of: published))
        #expect(address.path.hasSuffix("/pack-assets/\(published.fileName)"))
        #expect(StickerPackFilmHTTPFetcher.url(of: pending) == nil)
    }

    // MARK: - Le chemin nominal

    @Test("le film d'un sticker se retrouve par son pack, se télécharge une fois, puis se lit du disque")
    func findsTheFilmThroughItsPackThenReadsFromDisk() async throws {
        let film = try Self.film(Self.calin, loopFrom: 30)
        let server = Server(films: [film.sha256: Self.calin])
        let shop = Shop([Self.pack(items: [Self.item("calin", film: film), Self.item("salut")])])
        let store = Self.store(server, shop: shop)

        let first = try #require(await store.film(forTemplateId: "pack.ours.calin"))
        let second = try #require(await store.film(forTemplateId: "pack.ours.calin"))

        #expect(first == second)
        #expect(first.loopFrom == 30)
        #expect(first.framesPerSecond == 30)
        #expect(try Data(contentsOf: first.url) == Self.calin)
        #expect(await shop.calls == ["ours"])
        #expect(await server.filmCalls == 1)
    }

    @Test("un sticker sans film reste son image, et son pack n'est demandé qu'une fois")
    func aStickerWithoutFilmCostsOnePackRead() async {
        let server = Server()
        let shop = Shop([Self.pack(items: [Self.item("salut")])])
        let store = Self.store(server, shop: shop)

        #expect(await store.film(forTemplateId: "pack.ours.salut") == nil)
        #expect(await store.film(forTemplateId: "pack.ours.salut") == nil)
        #expect(await store.film(forTemplateId: "pack.ours.inconnu") == nil)

        #expect(await shop.calls == ["ours"])
        #expect(await server.filmCalls == 0)
    }

    @Test("ce qui n'est pas un sticker de pack de créateur ne coûte aucune requête")
    func ignoresWhatIsNotACreatorPackSticker() async {
        let server = Server()
        let shop = Shop()
        let store = Self.store(server, shop: shop)

        let templateIds: [String?] = [
            nil, "", "cat.animes.duo-calin", "mee.salut", "pack.ours", "pack.Ours.calin", "pack.mee.salut",
        ]
        for templateId in templateIds {
            #expect(await store.film(forTemplateId: templateId) == nil)
        }

        #expect(await shop.calls.isEmpty)
        #expect(await server.filmCalls == 0)
    }

    // MARK: - Ce qu'on sait déjà

    @Test("un film appris ailleurs se joue sans demander le pack")
    func aNotedFilmNeedsNoPackRead() async throws {
        let film = try Self.film(Self.calin)
        let server = Server(films: [film.sha256: Self.calin])
        let shop = Shop()
        let store = Self.store(server, shop: shop)

        await store.note(film: film, forTemplateId: "pack.ours.calin-entier")
        let file = try #require(await store.film(forTemplateId: "pack.ours.calin-entier"))

        #expect(try Data(contentsOf: file.url) == Self.calin)
        #expect(await shop.calls.isEmpty)
    }

    @Test("un pack détaillé appris ailleurs dit ses films, et ceux qu'il n'a pas")
    func aNotedPackAnswersForAllItsStickers() async throws {
        let film = try Self.film(Self.calin)
        let server = Server(films: [film.sha256: Self.calin])
        let shop = Shop()
        let store = Self.store(server, shop: shop)

        await store.note(pack: Self.pack(items: [Self.item("calin", film: film), Self.item("salut")]))

        #expect(await store.film(forTemplateId: "pack.ours.calin") != nil)
        #expect(await store.film(forTemplateId: "pack.ours.salut") == nil)
        #expect(await shop.calls.isEmpty)
    }

    @Test("un résumé de pack, sans ses stickers, n'apprend rien")
    func aPackSummaryTeachesNothing() async throws {
        let film = try Self.film(Self.calin)
        let server = Server(films: [film.sha256: Self.calin])
        let shop = Shop([Self.pack(items: [Self.item("calin", film: film)])])
        let store = Self.store(server, shop: shop)

        await store.note(pack: Self.pack(items: []))

        #expect(await store.film(forTemplateId: "pack.ours.calin") != nil)
        #expect(await shop.calls == ["ours"])
    }

    // MARK: - Des octets vérifiés

    @Test("des octets qui ne sont pas ceux de l'empreinte ne se jouent pas et ne s'écrivent pas")
    func refusesBytesThatDoNotMatch() async throws {
        let film = try Self.film(Self.calin)
        let server = Server(films: [film.sha256: Self.danse])
        let directory = Self.freshDirectory()
        let store = Self.store(server, directory: directory)

        #expect(await store.file(for: film) == nil)
        #expect(!FileManager.default.fileExists(atPath: directory.appendingPathComponent(film.fileName).path))
    }

    @Test("un film altéré sur le disque s'efface et se retélécharge")
    func aTamperedFileIsDownloadedAgain() async throws {
        let film = try Self.film(Self.calin)
        let server = Server(films: [film.sha256: Self.calin])
        let directory = Self.freshDirectory()
        let clock = Clock()
        _ = await Self.store(server, directory: directory, clock: clock).file(for: film)
        try Self.danse.write(to: directory.appendingPathComponent(film.fileName))

        let relaunched = Self.store(server, directory: directory, clock: clock)
        let file = try #require(await relaunched.file(for: film))

        #expect(try Data(contentsOf: file.url) == Self.calin)
        #expect(await server.filmCalls == 2)
    }

    @Test("un film plus lourd que la borne ne se demande pas")
    func aFilmOverTheBoundIsNeverFetched() async throws {
        let heavy = try #require(StickerPackItemFilm(
            sha256: Self.sha256(Self.calin), bytes: StickerPackFilmStore.maxFilmBytes + 1, frames: 90, loopFrom: 0,
            src: "\(Self.sha256(Self.calin).prefix(16)).lottie"
        ))
        let server = Server(films: [heavy.sha256: Self.calin])
        let store = Self.store(server)

        #expect(await store.file(for: heavy) == nil)
        #expect(await server.filmCalls == 0)
    }

    // MARK: - Les planchers

    @Test("un film qui ne répond pas ne se redemande pas avant son plancher")
    func aFailedFilmWaitsForItsFloor() async throws {
        let film = try Self.film(Self.calin)
        let server = Server()
        let clock = Clock()
        let store = Self.store(server, clock: clock)

        #expect(await store.file(for: film) == nil)
        #expect(await store.file(for: film) == nil)
        #expect(await server.filmCalls == 1)

        await server.serve(film.sha256, Self.calin)
        clock.advance(StickerPackFilmStore.filmRetryFloor)

        #expect(await store.file(for: film) != nil)
        #expect(await server.filmCalls == 2)
    }

    @Test("un pack qui ne répond pas ne se redemande pas avant son plancher")
    func aFailedPackWaitsForItsFloor() async throws {
        let film = try Self.film(Self.calin)
        let server = Server(films: [film.sha256: Self.calin])
        let shop = Shop()
        let clock = Clock()
        let store = Self.store(server, shop: shop, clock: clock)

        #expect(await store.film(forTemplateId: "pack.ours.calin") == nil)
        #expect(await store.film(forTemplateId: "pack.ours.calin") == nil)
        #expect(await shop.calls == ["ours"])

        await shop.publish(Self.pack(items: [Self.item("calin", film: film)]))
        clock.advance(StickerPackFilmStore.packRetryFloor)

        #expect(await store.film(forTemplateId: "pack.ours.calin") != nil)
        #expect(await shop.calls == ["ours", "ours"])
    }

    @Test("un pack lu se relit quand sa lecture a vieilli")
    func aPackIsReadAgainOnceStale() async throws {
        let film = try Self.film(Self.calin)
        let server = Server(films: [film.sha256: Self.calin])
        let shop = Shop([Self.pack(items: [Self.item("salut")])])
        let clock = Clock()
        let store = Self.store(server, shop: shop, clock: clock)

        #expect(await store.film(forTemplateId: "pack.ours.calin") == nil)
        await shop.publish(Self.pack(items: [Self.item("calin", film: film)]))
        clock.advance(StickerPackFilmStore.packLifetime)

        #expect(await store.film(forTemplateId: "pack.ours.calin") != nil)
        #expect(await shop.calls == ["ours", "ours"])
    }

    // MARK: - D'où qu'il vienne

    private struct NamedStore: StickerFilmStoreProviding {
        let name: String

        func film(forTemplateId templateId: String?) async -> StickerFilmFile? {
            StickerFilmFile(url: URL(fileURLWithPath: "/\(name)"), loopFrom: 0, framesPerSecond: 30)
        }
    }

    @Test("un sticker de pack demande au magasin des packs, tout autre à celui du catalogue")
    func routesByTheKindOfSticker() async {
        let sources = StickerFilmSources(catalogue: NamedStore(name: "catalogue"), packs: NamedStore(name: "packs"))

        #expect(await sources.film(forTemplateId: "pack.ours.calin")?.url.lastPathComponent == "packs")
        #expect(await sources.film(forTemplateId: "cat.animes.duo-calin")?.url.lastPathComponent == "catalogue")
        #expect(await sources.film(forTemplateId: "pack.ours")?.url.lastPathComponent == "catalogue")
        #expect(await sources.film(forTemplateId: nil)?.url.lastPathComponent == "catalogue")
    }

    // MARK: - Le plafond du dossier

    @Test("au-delà du plafond, le film vu il y a le plus longtemps sort, et revient à la vue suivante")
    func theLeastRecentlySeenFilmLeavesOverTheCeiling() async throws {
        let bytes = ([0x61, 0x62, 0x63] as [UInt8]).map { Data(repeating: $0, count: 100) }
        let films = try bytes.map { try Self.film($0) }
        let server = Server(films: Dictionary(uniqueKeysWithValues: zip(films.map(\.sha256), bytes)))
        let directory = Self.freshDirectory()
        let clock = Clock()
        let store = StickerPackFilmStore(
            directory: directory,
            fetcher: server,
            detail: { _ in throw URLError(.fileDoesNotExist) },
            ceiling: StickerFilmCeiling(bytes: 250, relief: 200),
            now: { clock.now }
        )
        let isKept = { (film: StickerPackItemFilm) in
            FileManager.default.fileExists(atPath: directory.appendingPathComponent(film.fileName).path)
        }

        for film in films {
            _ = await store.file(for: film)
            clock.advance(10)
        }
        #expect(films.map(isKept) == [false, true, true])

        let back = await store.file(for: films[0])

        #expect(back != nil)
        #expect(films.map(isKept) == [true, false, true])
        #expect(await server.filmCalls == 4)
    }

    /// Répond sous le nom de la première langue qu'on lui remet, pour dire ce
    /// qui lui est parvenu.
    private struct LanguageEchoStore: StickerFilmStoreProviding {
        func film(forTemplateId templateId: String?) async -> StickerFilmFile? {
            await film(forTemplateId: templateId, readerLanguages: [])
        }

        func film(forTemplateId templateId: String?, readerLanguages: [String]) async -> StickerFilmFile? {
            StickerFilmFile(
                url: URL(fileURLWithPath: "/\(readerLanguages.first ?? "sans-langue")"),
                loopFrom: 0,
                framesPerSecond: 30
            )
        }
    }

    @Test("les langues du lecteur parviennent au magasin qui répond : un sticker écrit se joue dans la sienne")
    func carriesTheReaderLanguagesToTheAnsweringStore() async {
        let sources = StickerFilmSources(catalogue: LanguageEchoStore(), packs: LanguageEchoStore())

        let written = await sources.film(forTemplateId: "cat.moqueurs.xptdr-papier", readerLanguages: ["de", "fr"])
        let packed = await sources.film(forTemplateId: "pack.ours.calin", readerLanguages: ["es"])
        let plain = await sources.film(forTemplateId: "cat.moqueurs.xptdr-papier")

        #expect(written?.url.lastPathComponent == "de")
        #expect(packed?.url.lastPathComponent == "es")
        #expect(plain?.url.lastPathComponent == "sans-langue")
    }
}
