import CryptoKit
import Foundation
import Testing
import os
@testable import MeeshySDK

@Suite("Plafond d'un dossier de films — le moins récemment vu sort d'abord, un épinglé jamais")
struct StickerFilmCeilingTests {
    private static let dawn = Date(timeIntervalSince1970: 1_800_000_000)

    private static func kept(_ name: String, seen seconds: TimeInterval, bytes: Int = 100) -> StickerKeptFilm {
        StickerKeptFilm(name: name, bytes: bytes, lastSeen: dawn.addingTimeInterval(seconds))
    }

    private static let four = [kept("c", seen: 20), kept("a", seen: 0), kept("d", seen: 30), kept("b", seen: 10)]

    @Test("sous le plafond, rien ne sort")
    func nothingLeavesUnderTheCeiling() {
        let ceiling = StickerFilmCeiling(bytes: 400, relief: 200)

        #expect(ceiling.evicted(from: Self.four, keeping: []).isEmpty)
    }

    @Test("au-delà, les films sortent du moins récemment vu au plus récent, jusqu'au cran sous le plafond")
    func theLeastRecentlySeenLeaveFirst() {
        let ceiling = StickerFilmCeiling(bytes: 300, relief: 200)

        #expect(ceiling.evicted(from: Self.four, keeping: []) == ["a", "b"])
    }

    @Test("un film épinglé ne sort jamais, même le plus ancien")
    func aPinnedFilmNeverLeaves() {
        let ceiling = StickerFilmCeiling(bytes: 300, relief: 200)

        #expect(ceiling.evicted(from: Self.four, keeping: ["a"]) == ["b", "c"])
    }

    @Test("quand tout est épinglé, rien ne sort, même au-dessus du plafond")
    func nothingLeavesWhenEverythingIsPinned() {
        let ceiling = StickerFilmCeiling(bytes: 100, relief: 50)

        #expect(ceiling.evicted(from: Self.four, keeping: ["a", "b", "c", "d"]).isEmpty)
    }

    @Test("à date égale, l'ordre des noms départage : deux lectures rendent la même sortie")
    func tiesAreBrokenByName() {
        let ceiling = StickerFilmCeiling(bytes: 150, relief: 100)
        let twins = [Self.kept("b", seen: 0), Self.kept("a", seen: 0)]

        #expect(ceiling.evicted(from: twins, keeping: []) == ["a"])
        #expect(ceiling.evicted(from: twins.reversed(), keeping: []) == ["a"])
    }

    @Test("sans cran déclaré, une sortie ramène aux neuf dixièmes du plafond, et jamais au-dessus de lui")
    func reliefStaysUnderTheCeiling() {
        #expect(StickerFilmCeiling(bytes: 1000).relief == 900)
        #expect(StickerFilmCeiling(bytes: 100, relief: 500).relief == 100)
    }
}

@Suite("Magasin des films de stickers — un dossier borné, favoris et récents gardés")
struct StickerFilmStoreCeilingTests {

    // MARK: - Le réseau, l'horloge et les épingles de l'épreuve

    private actor Server: StickerFilmFetching {
        private let index: Data
        private let films: [String: Data]
        private(set) var filmCalls: [String] = []

        init(_ films: [String: Data]) {
            self.films = films
            self.index = StickerFilmStoreCeilingTests.index(films)
        }

        func fetchIndex() async throws -> Data { index }

        func fetchFilm(_ film: StickerFilmRef) async throws -> Data {
            filmCalls.append(film.template.name)
            guard let data = films[film.template.name] else { throw URLError(.fileDoesNotExist) }
            return data
        }
    }

    private final class Clock: Sendable {
        private let instant = OSAllocatedUnfairLock<Date>(initialState: Date(timeIntervalSince1970: 1_800_000_000))

        var now: Date { instant.withLock { $0 } }
        func advance(_ seconds: TimeInterval) { instant.withLock { $0 = $0.addingTimeInterval(seconds) } }
    }

    private struct Pins: StickerFilmPinning {
        let templateIds: Set<String>

        func pinnedTemplateIds() async -> Set<String> { templateIds }
    }

    private static let films: [String: Data] = [
        "a": Data(repeating: 0x61, count: 100),
        "b": Data(repeating: 0x62, count: 100),
        "c": Data(repeating: 0x63, count: 100),
        "d": Data(repeating: 0x64, count: 100),
    ]

    private static func digest(_ data: Data) -> String {
        String(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined().prefix(16))
    }

    private static func index(_ films: [String: Data]) -> Data {
        let rows = films.map { name, bytes in "\"\(name)\":[\"00000000\",0,\"\(digest(bytes))\"]" }
        return Data("{\"version\":1,\"fps\":30,\"films\":{\"animes\":{\(rows.sorted().joined(separator: ","))}}}".utf8)
    }

    private static func freshDirectory() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("sticker-films-\(UUID().uuidString)")
    }

    private static func file(_ name: String, in directory: URL) -> URL {
        directory.appendingPathComponent("\(digest(films[name] ?? Data())).lottie")
    }

    private static func modified(_ name: String, in directory: URL) throws -> Date {
        let values = try file(name, in: directory).resourceValues(forKeys: [.contentModificationDateKey])
        return try #require(values.contentModificationDate)
    }

    private static func kept(in directory: URL) -> [String] {
        films.keys.sorted().filter { FileManager.default.fileExists(atPath: file($0, in: directory).path) }
    }

    /// Trois films de cent octets dépassent ce plafond ; une sortie ramène à deux.
    private static func store(
        _ server: Server,
        directory: URL,
        clock: Clock,
        pins: Set<String>? = []
    ) -> StickerFilmStore {
        StickerFilmStore(
            directory: directory,
            fetcher: server,
            ceiling: StickerFilmCeiling(bytes: 250, relief: 200),
            pinning: pins.map { Pins(templateIds: $0) },
            now: { clock.now }
        )
    }

    private static func see(_ names: [String], in store: StickerFilmStore, clock: Clock) async {
        for name in names {
            _ = await store.film(forTemplateId: "cat.animes.\(name)")
            clock.advance(10)
        }
    }

    // MARK: - Le plafond

    @Test("au-delà du plafond, le film vu il y a le plus longtemps sort")
    func theLeastRecentlySeenFilmLeaves() async {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let store = Self.store(Server(Self.films), directory: directory, clock: clock)

        await Self.see(["a", "b", "c"], in: store, clock: clock)

        #expect(Self.kept(in: directory) == ["b", "c"])
    }

    @Test("un film revu reste : c'est celui qu'on n'a pas revu qui sort")
    func aFilmSeenAgainStays() async {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let store = Self.store(Server(Self.films), directory: directory, clock: clock)

        await Self.see(["a", "b", "a", "c"], in: store, clock: clock)

        #expect(Self.kept(in: directory) == ["a", "c"])
    }

    @Test("un film sorti se retélécharge à la vue suivante")
    func anEvictedFilmComesBackWhenSeenAgain() async throws {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let server = Server(Self.films)
        let store = Self.store(server, directory: directory, clock: clock)
        await Self.see(["a", "b", "c"], in: store, clock: clock)

        let back = try #require(await store.film(forTemplateId: "cat.animes.a"))

        #expect(try Data(contentsOf: back.url) == Self.films["a"])
        #expect(await server.filmCalls == ["a", "b", "c", "a"])
        #expect(Self.kept(in: directory) == ["a", "c"])
    }

    // MARK: - Les épingles

    @Test("un favori ne sort jamais, même le plus ancien")
    func aPinnedFilmNeverLeaves() async {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let store = Self.store(Server(Self.films), directory: directory, clock: clock, pins: ["cat.animes.a"])

        await Self.see(["a", "b", "c"], in: store, clock: clock)

        #expect(Self.kept(in: directory) == ["a", "c"])
    }

    @Test("tant que l'hôte n'a pas dit ce qu'il épingle, rien ne sort ; dès qu'il l'a dit, le dossier repasse sous son plafond")
    func nothingLeavesUntilPinsAreKnown() async {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let store = Self.store(Server(Self.films), directory: directory, clock: clock, pins: nil)

        await Self.see(["a", "b", "c"], in: store, clock: clock)
        #expect(Self.kept(in: directory) == ["a", "b", "c"])

        await store.keep(pinnedBy: Pins(templateIds: ["cat.animes.b"]))
        await Self.see(["d"], in: store, clock: clock)
        #expect(Self.kept(in: directory) == ["b", "d"])
    }

    // MARK: - D'un lancement à l'autre

    @Test("la dernière vue d'un film survit au relancement")
    func theLastViewSurvivesARelaunch() async {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let server = Server(Self.films)
        let first = Self.store(server, directory: directory, clock: clock)
        await Self.see(["a", "b"], in: first, clock: clock)
        clock.advance(2 * StickerFilmLedger.touchFloor)
        await Self.see(["a"], in: first, clock: clock)

        let relaunched = Self.store(server, directory: directory, clock: clock)
        await Self.see(["c"], in: relaunched, clock: clock)

        #expect(Self.kept(in: directory) == ["a", "c"])
    }

    @Test("une bulle qui repasse à l'écran n'écrit rien : la date du fichier n'avance pas avant une heure")
    func servingAgainWithinTheHourDoesNotTouchTheDisk() async throws {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let store = Self.store(Server(Self.films), directory: directory, clock: clock)
        let written = clock.now
        await Self.see(["a"], in: store, clock: clock)

        clock.advance(60)
        await Self.see(["a"], in: store, clock: clock)
        let afterAMinute = try Self.modified("a", in: directory)
        #expect(abs(afterAMinute.timeIntervalSince(written)) < 1)

        clock.advance(StickerFilmLedger.touchFloor)
        let seenAgain = clock.now
        await Self.see(["a"], in: store, clock: clock)
        let afterAnHour = try Self.modified("a", in: directory)
        #expect(abs(afterAnHour.timeIntervalSince(seenAgain)) < 1)
    }
}
