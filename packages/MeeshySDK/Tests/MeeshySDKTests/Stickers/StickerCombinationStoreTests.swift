import Foundation
import Testing
import os
@testable import MeeshySDK

@Suite("Magasin des combinaisons de stickers — la copie d'abord, relue en arrière-plan")
struct StickerCombinationStoreTests {

    // MARK: - Le réseau et l'horloge de l'épreuve

    private actor Server: StickerCombinationFetching {
        private var file: Data?
        private var gate: CheckedContinuation<Void, Never>?
        private var gated: Bool
        private(set) var calls = 0

        init(file: Data?, gated: Bool = false) {
            self.file = file
            self.gated = gated
        }

        func fetchCombinations() async throws -> Data {
            calls += 1
            if gated { await withCheckedContinuation { gate = $0 } }
            guard let file else { throw URLError(.notConnectedToInternet) }
            return file
        }

        func serve(_ file: Data?) { self.file = file }
        func release() { gated = false; gate?.resume(); gate = nil }
    }

    private final class Clock: Sendable {
        private let instant = OSAllocatedUnfairLock<Date>(initialState: Date(timeIntervalSince1970: 1_800_000_000))

        var now: Date { instant.withLock { $0 } }
        func advance(_ seconds: TimeInterval) { instant.withLock { $0 = $0.addingTimeInterval(seconds) } }
    }

    private static let calin = StickerCombination(
        key: "calin", a: "cat.animes.duo-calin-a", b: "cat.animes.duo-calin-b", fusion: "cat.animes.duo-calin")
    private static let tope = StickerCombination(
        key: "tope", a: "cat.animes.duo-tope-a", b: "cat.animes.duo-tope-b", fusion: "cat.animes.duo-tope")

    private static func file(_ combinations: [StickerCombination], version: Int = 1) -> Data {
        let rows = combinations.map {
            "{\"key\":\"\($0.key)\",\"a\":\"\($0.a)\",\"b\":\"\($0.b)\",\"fusion\":\"\($0.fusion)\"}"
        }
        return Data("{\"version\":\(version),\"combinations\":[\(rows.joined(separator: ","))]}".utf8)
    }

    private static func freshDirectory() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("sticker-combinations-\(UUID().uuidString)")
    }

    private static func store(
        _ server: Server,
        directory: URL = freshDirectory(),
        clock: Clock = Clock()
    ) -> StickerCombinationStore {
        StickerCombinationStore(directory: directory, fetcher: server, now: { clock.now })
    }

    // MARK: - La copie d'abord

    @Test("sans copie, la table est vide et ne coûte aucune requête")
    func startsEmptyWithoutTouchingTheNetwork() async {
        let server = Server(file: Self.file([Self.calin]))
        let store = Self.store(server)

        #expect(store.storedTable() == .empty)
        #expect(await server.calls == 0)
    }

    @Test("la première relecture rend la table et la garde sur le disque")
    func fetchesThenKeepsTheTable() async throws {
        let directory = Self.freshDirectory()
        let server = Server(file: Self.file([Self.calin, Self.tope]))
        let store = Self.store(server, directory: directory)

        let table = try #require(await store.revalidated())

        #expect(table.combinations == [Self.calin, Self.tope])
        #expect(store.storedTable() == table)
        #expect(await server.calls == 1)
    }

    @Test("au lancement suivant, la copie du disque répond sans réseau")
    func servesTheDiskCopyAfterRelaunch() async {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let server = Server(file: Self.file([Self.calin]))
        _ = await Self.store(server, directory: directory, clock: clock).revalidated()
        await server.serve(nil)

        let relaunched = Self.store(server, directory: directory, clock: clock)

        #expect(relaunched.storedTable().combinations == [Self.calin])
        #expect(await relaunched.revalidated() == nil)
        #expect(await server.calls == 1)
    }

    // MARK: - La relecture

    @Test("une copie récente ne se relit pas ; passé sa durée, elle se relit une fois")
    func revalidatesOnlyAnAgedCopy() async throws {
        let clock = Clock()
        let server = Server(file: Self.file([Self.calin]))
        let store = Self.store(server, clock: clock)
        _ = await store.revalidated()

        clock.advance(StickerCombinationStore.lifetime - 1)
        #expect(await store.revalidated() == nil)

        await server.serve(Self.file([Self.calin, Self.tope]))
        clock.advance(2)
        let fresh = try #require(await store.revalidated())

        #expect(fresh.combinations == [Self.calin, Self.tope])
        #expect(store.storedTable() == fresh)
        #expect(await server.calls == 2)
    }

    @Test("sans copie, un échec ne se retente pas tout de suite, puis se retente")
    func waitsBeforeRetryingWithoutACopy() async throws {
        let clock = Clock()
        let server = Server(file: nil)
        let store = Self.store(server, clock: clock)

        #expect(await store.revalidated() == nil)
        await server.serve(Self.file([Self.calin]))
        #expect(await store.revalidated() == nil)
        #expect(await server.calls == 1)

        clock.advance(StickerCombinationStore.coldRetryFloor + 1)
        let table = try #require(await store.revalidated())
        #expect(table.combinations == [Self.calin])
        #expect(await server.calls == 2)
    }

    @Test("une copie ancienne que le réseau ne relit pas reste en place")
    func keepsTheCopyWhenTheNetworkFails() async {
        let clock = Clock()
        let server = Server(file: Self.file([Self.calin]))
        let store = Self.store(server, clock: clock)
        _ = await store.revalidated()
        await server.serve(nil)
        clock.advance(StickerCombinationStore.lifetime + 1)

        #expect(await store.revalidated() == nil)
        #expect(store.storedTable().combinations == [Self.calin])
    }

    @Test("deux relectures simultanées partagent une requête")
    func sharesOneFetchBetweenSimultaneousRevalidations() async throws {
        let server = Server(file: Self.file([Self.calin]), gated: true)
        let store = Self.store(server)

        let first = Task { await store.revalidated() }
        try await Task.sleep(for: .milliseconds(80))
        let second = Task { await store.revalidated() }
        try await Task.sleep(for: .milliseconds(80))
        await server.release()

        #expect(await first.value != nil)
        #expect(await second.value == first.value)
        #expect(await server.calls == 1)
    }

    // MARK: - Un fichier qu'on ne sait pas lire

    @Test("un fichier d'une version inconnue ne remplace pas la copie")
    func refusesAnUnknownVersion() async {
        let clock = Clock()
        let server = Server(file: Self.file([Self.calin]))
        let store = Self.store(server, clock: clock)
        _ = await store.revalidated()
        await server.serve(Self.file([Self.tope], version: 2))
        clock.advance(StickerCombinationStore.lifetime + 1)

        #expect(await store.revalidated() == nil)
        #expect(store.storedTable().combinations == [Self.calin])
    }

    @Test("un fichier illisible ne s'écrit pas")
    func refusesAnUnreadableFile() async {
        let directory = Self.freshDirectory()
        let server = Server(file: Data("<html>503</html>".utf8))
        let store = Self.store(server, directory: directory)

        #expect(await store.revalidated() == nil)
        #expect(store.storedTable() == .empty)
        #expect(!FileManager.default.fileExists(atPath: directory.appendingPathComponent("combinations.json").path))
    }

    @Test("la table lue du fichier applique ses refus : une clé déjà prise n'entre pas")
    func appliesTheTableRefusals() async throws {
        let squatter = StickerCombination(
            key: "calin", a: "cat.animes.duo-tope-a", b: "cat.animes.duo-tope-b", fusion: "cat.animes.duo-tope")
        let server = Server(file: Self.file([Self.calin, squatter]))
        let store = Self.store(server)

        let table = try #require(await store.revalidated())

        #expect(table.combinations == [Self.calin])
        #expect(table.refused.map(\.reason) == [.keyTaken])
    }

    // MARK: - La table des packs de créateurs (#22861)

    private static let servedByTheGateway = """
    { "success": true, "data": { "version": 1, "combinations": [
      { "key": "ours.calin", "a": "pack.ours.calin-a", "b": "pack.ours.calin-b", "fusion": "pack.ours.calin-entier",
        "fusionItem": { "key": "calin-entier", "title": "Câlin", "emoji": "🤗", "kind": "cinematic",
                        "mimeType": "image/png", "fileUrl": "/f/calin-entier.png", "width": 512, "height": 512,
                        "zones": [] } },
      { "key": "sans-moitiés" },
      { "key": "ours.tope", "a": "pack.ours.tope-a", "b": "pack.ours.tope-b", "fusion": "pack.ours.tope-entier",
        "fusionItem": { "key": "tope-entier", "fileUrl": "/f/tope-entier.png" } }
    ] } }
    """

    private static func signedIn() -> MockAPIClient {
        let api = MockAPIClient()
        api.authToken = "jeton"
        return api
    }

    @Test("la table des créateurs se lit entrée par entrée, et garde le sticker entier de chaque fusion")
    func theCreatorTableIsReadEntryByEntry() async throws {
        let api = Self.signedIn()
        api.stubWire("/sticker-combinations", json: Self.servedByTheGateway)

        let kept = try await StickerCreatorCombinationFetcher(api: api).fetchCombinations()
        let combinations = try #require(StickerCombinationIndex.combinations(in: kept))

        #expect(combinations.map(\.key) == ["ours.calin", "ours.tope"])
        #expect(combinations.first?.fusionItem?.fileUrl == "/f/calin-entier.png")
        #expect(api.lastRequest?.method == "GET")
    }

    @Test("une session sans compte inscrit ne demande pas la table des créateurs")
    func anAnonymousSessionAsksNothing() async {
        let api = MockAPIClient()
        api.stubWire("/sticker-combinations", json: Self.servedByTheGateway)

        await #expect(throws: URLError.self) {
            _ = try await StickerCreatorCombinationFetcher(api: api).fetchCombinations()
        }
        #expect(api.requestCount == 0)
    }

    @Test("la table des créateurs se garde et se relit comme celle du catalogue")
    func theCreatorTableIsKeptLikeTheCatalogueOne() async throws {
        let api = Self.signedIn()
        api.stubWire("/sticker-combinations", json: Self.servedByTheGateway)
        let directory = Self.freshDirectory()
        let store = StickerCombinationStore(directory: directory, fetcher: StickerCreatorCombinationFetcher(api: api))

        let table = try #require(await store.revalidated())
        let relaunched = StickerCombinationStore(directory: directory, fetcher: StickerCreatorCombinationFetcher(api: api))

        #expect(table.combinations.map(\.key) == ["ours.calin", "ours.tope"])
        #expect(relaunched.storedTable() == table)
        #expect(relaunched.storedTable().combinations.first?.fusionItem?.key == "calin-entier")
    }

    @Test("une table d'une version inconnue ne s'écrit pas")
    func aCreatorTableOfAnUnknownVersionIsNotKept() async {
        let api = Self.signedIn()
        api.stubWire("/sticker-combinations", json: "{ \"success\": true, \"data\": { \"version\": 2, \"combinations\": [] } }")
        let store = StickerCombinationStore(
            directory: Self.freshDirectory(), fetcher: StickerCreatorCombinationFetcher(api: api))

        #expect(await store.revalidated() == nil)
        #expect(store.storedTable() == .empty)
    }

    @Test("le plancher sans copie se règle : la table des créateurs attend autant qu'une copie vieillie")
    func theColdFloorIsATunableOfTheStore() async {
        let clock = Clock()
        let server = Server(file: nil)
        let store = StickerCombinationStore(
            directory: Self.freshDirectory(), fetcher: server,
            coldRetryFloor: StickerCombinationStore.retryFloor, now: { clock.now })

        #expect(await store.revalidated() == nil)
        clock.advance(StickerCombinationStore.coldRetryFloor + 1)
        #expect(await store.revalidated() == nil)
        #expect(await server.calls == 1)

        clock.advance(StickerCombinationStore.retryFloor)
        #expect(await store.revalidated() == nil)
        #expect(await server.calls == 2)
    }
}
