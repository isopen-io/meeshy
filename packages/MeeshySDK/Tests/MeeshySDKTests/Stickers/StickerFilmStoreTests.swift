import CryptoKit
import Foundation
import Testing
import os
@testable import MeeshySDK

@Suite("Magasin des films de stickers — la copie d'abord, des octets vérifiés")
struct StickerFilmStoreTests {

    // MARK: - Le réseau et l'horloge de l'épreuve

    private actor Server: StickerFilmFetching {
        private var index: Data?
        private var films: [String: Data]
        private var gate: CheckedContinuation<Void, Never>?
        private var gated: Bool
        private(set) var indexCalls = 0
        private(set) var filmCalls = 0

        init(index: Data?, films: [String: Data] = [:], gated: Bool = false) {
            self.index = index
            self.films = films
            self.gated = gated
        }

        func fetchIndex() async throws -> Data {
            indexCalls += 1
            guard let index else { throw URLError(.notConnectedToInternet) }
            return index
        }

        func fetchFilm(_ film: StickerFilmRef) async throws -> Data {
            filmCalls += 1
            if gated { await withCheckedContinuation { gate = $0 } }
            guard let data = films[film.template.name] else { throw URLError(.fileDoesNotExist) }
            return data
        }

        func serve(index: Data?) { self.index = index }
        func serve(film name: String, _ data: Data?) { films[name] = data }
        func release() { gated = false; gate?.resume(); gate = nil }
    }

    private final class Clock: Sendable {
        private let instant = OSAllocatedUnfairLock<Date>(initialState: Date(timeIntervalSince1970: 1_800_000_000))

        var now: Date { instant.withLock { $0 } }
        func advance(_ seconds: TimeInterval) { instant.withLock { $0 = $0.addingTimeInterval(seconds) } }
    }

    private static func digest(_ data: Data) -> String {
        String(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined().prefix(16))
    }

    private static func index(_ films: [String: (loopFrom: Int, bytes: Data)]) -> Data {
        let rows = films.map { name, film in "\"\(name)\":[\"00000000\",\(film.loopFrom),\"\(digest(film.bytes))\"]" }
        return Data("{\"version\":1,\"fps\":30,\"films\":{\"animes\":{\(rows.sorted().joined(separator: ","))}}}".utf8)
    }

    private static func freshDirectory() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("sticker-films-\(UUID().uuidString)")
    }

    private static func store(_ server: Server, directory: URL = freshDirectory(), clock: Clock = Clock()) -> StickerFilmStore {
        StickerFilmStore(directory: directory, fetcher: server, now: { clock.now })
    }

    private static let calin = Data("le film du câlin".utf8)
    private static let soleil = Data("le film du soleil".utf8)

    // MARK: - Le chemin nominal

    @Test("un film se télécharge une fois, puis se lit du disque")
    func downloadsOnceThenReadsFromDisk() async throws {
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]), films: ["duo-calin": Self.calin])
        let store = Self.store(server)

        let first = try #require(await store.film(forTemplateId: "cat.animes.duo-calin"))
        let second = try #require(await store.film(forTemplateId: "cat.animes.duo-calin"))

        #expect(first == second)
        #expect(first.loopFrom == 48)
        #expect(first.framesPerSecond == 30)
        #expect(try Data(contentsOf: first.url) == Self.calin)
        #expect(await server.indexCalls == 1)
        #expect(await server.filmCalls == 1)
    }

    @Test("au lancement suivant, la copie du disque répond sans réseau")
    func servesTheDiskCopyAfterRelaunch() async throws {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]), films: ["duo-calin": Self.calin])
        _ = await Self.store(server, directory: directory, clock: clock).film(forTemplateId: "cat.animes.duo-calin")
        await server.serve(index: nil)
        await server.serve(film: "duo-calin", nil)

        let relaunched = Self.store(server, directory: directory, clock: clock)
        let film = try #require(await relaunched.film(forTemplateId: "cat.animes.duo-calin"))

        #expect(try Data(contentsOf: film.url) == Self.calin)
        #expect(await server.indexCalls == 1)
        #expect(await server.filmCalls == 1)
    }

    @Test("ce qui n'est pas un sticker du catalogue ne coûte aucune requête")
    func ignoresWhatIsNotACatalogueSticker() async {
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]))
        let store = Self.store(server)

        #expect(await store.film(forTemplateId: "mee.coeur") == nil)
        #expect(await store.film(forTemplateId: nil) == nil)
        #expect(await server.indexCalls == 0)
    }

    // MARK: - Des octets vérifiés

    @Test("des octets qui ne sont pas ceux que l'index annonce ne s'écrivent pas")
    func refusesBytesThatDoNotMatchTheirDigest() async {
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]), films: ["duo-calin": Data("altéré en route".utf8)])
        let directory = Self.freshDirectory()
        let store = Self.store(server, directory: directory)

        #expect(await store.film(forTemplateId: "cat.animes.duo-calin") == nil)
        #expect(!FileManager.default.fileExists(atPath: directory.appendingPathComponent("\(Self.digest(Self.calin)).lottie").path))
    }

    @Test("un film altéré sur le disque s'efface et se retélécharge")
    func redownloadsAFileAlteredOnDisk() async throws {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]), films: ["duo-calin": Self.calin])
        let written = try #require(await Self.store(server, directory: directory, clock: clock).film(forTemplateId: "cat.animes.duo-calin"))
        try Data("abîmé".utf8).write(to: written.url)

        let relaunched = Self.store(server, directory: directory, clock: clock)
        let film = try #require(await relaunched.film(forTemplateId: "cat.animes.duo-calin"))

        #expect(try Data(contentsOf: film.url) == Self.calin)
        #expect(await server.filmCalls == 2)
    }

    @Test("deux demandes simultanées du même film partagent une requête")
    func sharesOneDownloadBetweenSimultaneousRequests() async throws {
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]), films: ["duo-calin": Self.calin], gated: true)
        let store = Self.store(server)

        let first = Task { await store.film(forTemplateId: "cat.animes.duo-calin") }
        try await Task.sleep(for: .milliseconds(80))
        let second = Task { await store.film(forTemplateId: "cat.animes.duo-calin") }
        try await Task.sleep(for: .milliseconds(80))
        await server.release()

        #expect(await first.value != nil)
        #expect(await second.value == first.value)
        #expect(await server.filmCalls == 1)
    }

    @Test("un téléchargement raté ne se retente pas tout de suite, puis se retente")
    func waitsBeforeRetryingAFailedDownload() async {
        let clock = Clock()
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]))
        let store = Self.store(server, clock: clock)

        #expect(await store.film(forTemplateId: "cat.animes.duo-calin") == nil)
        await server.serve(film: "duo-calin", Self.calin)
        #expect(await store.film(forTemplateId: "cat.animes.duo-calin") == nil)
        #expect(await server.filmCalls == 1)

        clock.advance(StickerFilmStore.filmRetryFloor + 1)
        #expect(await store.film(forTemplateId: "cat.animes.duo-calin") != nil)
        #expect(await server.filmCalls == 2)
    }

    // MARK: - L'index, sa copie d'abord

    @Test("un sticker absent d'une copie récente n'a pas de film, sans relire l'index")
    func doesNotRefetchAFreshIndexForAnUnknownSticker() async {
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]))
        let store = Self.store(server)

        #expect(await store.film(forTemplateId: "cat.animes.soleil") == nil)
        #expect(await store.film(forTemplateId: "cat.animes.soleil") == nil)
        #expect(await server.indexCalls == 1)
    }

    @Test("un sticker absent d'une copie ancienne fait relire l'index une fois : le catalogue a grandi")
    func refetchesAnOlderIndexForAnUnknownSticker() async throws {
        let clock = Clock()
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]), films: ["soleil": Self.soleil])
        let store = Self.store(server, clock: clock)
        #expect(await store.film(forTemplateId: "cat.animes.soleil") == nil)

        await server.serve(index: Self.index(["duo-calin": (48, Self.calin), "soleil": (0, Self.soleil)]))
        clock.advance(StickerFilmStore.retryFloor + 1)
        let film = try #require(await store.film(forTemplateId: "cat.animes.soleil"))

        #expect(film.loopFrom == 0)
        #expect(await server.indexCalls == 2)
    }

    @Test("sans réseau et sans copie, rien ne se joue, et l'index se redemande après un court délai")
    func retriesAMissingIndexAfterAShortDelay() async {
        let clock = Clock()
        let server = Server(index: nil, films: ["duo-calin": Self.calin])
        let store = Self.store(server, clock: clock)

        #expect(await store.film(forTemplateId: "cat.animes.duo-calin") == nil)
        #expect(await store.film(forTemplateId: "cat.animes.duo-calin") == nil)
        #expect(await server.indexCalls == 1)

        await server.serve(index: Self.index(["duo-calin": (48, Self.calin)]))
        clock.advance(StickerFilmStore.coldRetryFloor + 1)
        #expect(await store.film(forTemplateId: "cat.animes.duo-calin") != nil)
        #expect(await server.indexCalls == 2)
    }

    @Test("une copie périmée sert tout de suite, et se relit en arrière-plan")
    func servesAStaleIndexAndRevalidatesInTheBackground() async throws {
        let clock = Clock()
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]), films: ["duo-calin": Self.calin])
        let store = Self.store(server, clock: clock)
        _ = await store.film(forTemplateId: "cat.animes.duo-calin")

        clock.advance(StickerFilmStore.indexLifetime + 1)
        #expect(await store.film(forTemplateId: "cat.animes.duo-calin") != nil)
        var waits = 0
        while await server.indexCalls < 2, waits < 100 {
            try await Task.sleep(for: .milliseconds(20))
            waits += 1
        }

        #expect(await server.indexCalls == 2)
        #expect(await server.filmCalls == 1)
        #expect(await store.film(forTemplateId: "cat.animes.duo-calin") != nil)
        #expect(await server.indexCalls == 2)
    }

    @Test("un film retourné depuis la copie de l'index se retrouve sous sa nouvelle empreinte")
    func followsAFilmThatWasShotAgain() async throws {
        let clock = Clock()
        let reshot = Data("le film du câlin, retourné".utf8)
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]), films: ["duo-calin": Self.calin])
        let directory = Self.freshDirectory()
        let store = Self.store(server, directory: directory, clock: clock)
        let old = try #require(await store.film(forTemplateId: "cat.animes.duo-calin"))
        try FileManager.default.removeItem(at: old.url)

        await server.serve(index: Self.index(["duo-calin": (12, reshot)]))
        await server.serve(film: "duo-calin", reshot)
        clock.advance(StickerFilmStore.retryFloor + 1)
        let film = try #require(await store.film(forTemplateId: "cat.animes.duo-calin"))

        #expect(film.loopFrom == 12)
        #expect(film.url.lastPathComponent == "\(Self.digest(reshot)).lottie")
        #expect(try Data(contentsOf: film.url) == reshot)
    }

    @Test("un film que l'index n'annonce plus quitte le disque")
    func prunesFilmsTheIndexNoLongerAnnounces() async throws {
        let clock = Clock()
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]), films: ["duo-calin": Self.calin])
        let store = Self.store(server, clock: clock)
        let old = try #require(await store.film(forTemplateId: "cat.animes.duo-calin"))

        await server.serve(index: Self.index(["soleil": (0, Self.soleil)]))
        #expect(await store.refresh())

        #expect(!FileManager.default.fileExists(atPath: old.url.path))
        #expect(await store.film(forTemplateId: "cat.animes.duo-calin") == nil)
    }

    // MARK: - L'index, pour qui liste les stickers

    @Test("l'index dit quels stickers ont un film, sans télécharger aucun film")
    func tellsWhichStickersHaveAFilm() async throws {
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]), films: ["duo-calin": Self.calin])
        let store = Self.store(server)

        let index = try #require(await store.filmIndex())

        #expect(index.hasFilm(templateId: "cat.animes.duo-calin"))
        #expect(!index.hasFilm(templateId: "cat.animes.soleil"))
        #expect(!index.hasFilm(templateId: "mee.coeur"))
        #expect(!index.hasFilm(templateId: nil))
        #expect(await server.indexCalls == 1)
        #expect(await server.filmCalls == 0)
    }

    @Test("la copie de l'index répond au lancement suivant, sans réseau")
    func servesTheStoredIndexAfterRelaunch() async throws {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let server = Server(index: Self.index(["duo-calin": (48, Self.calin)]))
        _ = await Self.store(server, directory: directory, clock: clock).filmIndex()
        await server.serve(index: nil)

        let relaunched = Self.store(server, directory: directory, clock: clock)
        let index = try #require(await relaunched.filmIndex())

        #expect(index.count == 1)
        #expect(await server.indexCalls == 1)
    }

    @Test("sans copie ni réseau, il n'y a pas d'index, et la relecture ne martèle pas")
    func hasNoIndexWithoutCopyNorNetwork() async {
        let server = Server(index: nil)
        let store = Self.store(server)

        #expect(await store.filmIndex() == nil)
        #expect(await store.filmIndex() == nil)
        #expect(await server.indexCalls == 1)
    }
}
