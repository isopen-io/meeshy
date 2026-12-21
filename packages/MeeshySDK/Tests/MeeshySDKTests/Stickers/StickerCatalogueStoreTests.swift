import Foundation
import Testing
import os
@testable import MeeshySDK

@Suite("Magasin du catalogue de stickers — la copie d'abord, le réseau pour ce qui manque")
struct StickerCatalogueStoreTests {

    // MARK: - Le réseau et l'horloge de l'épreuve

    private actor Server: StickerCatalogueFetching {
        private var documents: [String: Data]
        private var gate: CheckedContinuation<Void, Never>?
        private var gated: Bool
        private(set) var calls: [String] = []

        init(_ documents: [String: Data], gated: Bool = false) {
            self.documents = documents
            self.gated = gated
        }

        func fetchDocument(_ name: String) async throws -> Data {
            calls.append(name)
            if gated { await withCheckedContinuation { gate = $0 } }
            guard let document = documents[name] else { throw URLError(.notConnectedToInternet) }
            return document
        }

        func serve(_ name: String, _ document: Data?) { documents[name] = document }
        func release() { gated = false; gate?.resume(); gate = nil }
        func count(of name: String) -> Int { calls.filter { $0 == name }.count }
    }

    private final class Clock: Sendable {
        private let instant = OSAllocatedUnfairLock<Date>(initialState: Date(timeIntervalSince1970: 1_800_000_000))

        var now: Date { instant.withLock { $0 } }
        func advance(_ seconds: TimeInterval) { instant.withLock { $0 = $0.addingTimeInterval(seconds) } }
    }

    private static func core(_ ids: [String], version: Int = 1) -> Data {
        let rows = ids.map { "{\"id\":\"fait-main.\($0)\",\"f\":\"meeshy-fait-main\",\"t\":\"\($0)\",\"m\":\"joie\",\"c\":\"jeune\",\"k\":[\"\($0)\"],\"r\":\"svg\"}" }
        return Data("{\"version\":\(version),\"moods\":[\"joie\"],\"stickers\":[\(rows.joined(separator: ","))]}".utf8)
    }

    private static func language(_ lang: String, label: String = "Joie") -> Data {
        Data("{\"lang\":\"\(lang)\",\"moods\":{\"joie\":{\"label\":\"\(label)\",\"words\":[\"youpi\"]}}}".utf8)
    }

    private static func served() -> [String: Data] {
        ["core": core(["tkt", "omg"]), "fr": language("fr"), "en": language("en", label: "Joy")]
    }

    private static func freshDirectory() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("sticker-catalogue-\(UUID().uuidString)")
    }

    private static func store(
        _ server: Server,
        directory: URL = freshDirectory(),
        clock: Clock = Clock()
    ) -> StickerCatalogueStore {
        StickerCatalogueStore(directory: directory, fetcher: server, now: { clock.now })
    }

    // MARK: - Le premier chargement

    @Test("sans copie, le catalogue vient du réseau, dans l'ordre des langues demandées")
    func loadsFromTheNetworkFirst() async throws {
        let server = Server(Self.served())
        let store = Self.store(server)

        let catalogue = try #require(await store.catalogue(languages: ["en", "fr"]))

        #expect(catalogue.core.stickers.map(\.id) == ["fait-main.tkt", "fait-main.omg"])
        #expect(catalogue.documents.map(\.lang) == ["en", "fr"])
        let calls = await server.calls
        #expect(Set(calls) == ["core", "en", "fr"])
        #expect(calls.count == 3)
    }

    @Test("au lancement suivant, la copie du disque répond sans réseau")
    func servesTheDiskCopyAfterRelaunch() async throws {
        let directory = Self.freshDirectory()
        let clock = Clock()
        let server = Server(Self.served())
        _ = await Self.store(server, directory: directory, clock: clock).catalogue(languages: ["fr"])
        await server.serve("core", nil)
        await server.serve("fr", nil)

        let relaunched = Self.store(server, directory: directory, clock: clock)
        let catalogue = try #require(await relaunched.catalogue(languages: ["fr"]))

        #expect(catalogue.core.stickers.count == 2)
        #expect(await server.calls.count == 2)
    }

    @Test("une langue de plus ne retélécharge que son document")
    func fetchesOnlyTheMissingDocument() async throws {
        let server = Server(Self.served())
        let store = Self.store(server)
        _ = await store.catalogue(languages: ["fr"])

        let catalogue = try #require(await store.catalogue(languages: ["fr", "en"]))

        #expect(catalogue.documents.map(\.lang) == ["fr", "en"])
        #expect(await server.count(of: "core") == 1)
        #expect(await server.count(of: "fr") == 1)
        #expect(await server.count(of: "en") == 1)
    }

    // MARK: - Ce qui manque

    @Test("une pièce qui manque ne rend rien, ne se retente pas tout de suite, puis se retente")
    func waitsBeforeRetryingAMissingDocument() async throws {
        let clock = Clock()
        let server = Server(["core": Self.core(["tkt"])])
        let store = Self.store(server, clock: clock)

        #expect(await store.catalogue(languages: ["fr"]) == nil)
        await server.serve("fr", Self.language("fr"))
        #expect(await store.catalogue(languages: ["fr"]) == nil)
        #expect(await server.count(of: "fr") == 1)

        clock.advance(StickerCatalogueStore.coldRetryFloor + 1)
        let catalogue = try #require(await store.catalogue(languages: ["fr"]))
        #expect(catalogue.documents.map(\.lang) == ["fr"])
        #expect(await server.count(of: "fr") == 2)
        #expect(await server.count(of: "core") == 1)
    }

    @Test("un nom qui n'est ni le noyau ni une langue du catalogue ne part pas sur le réseau")
    func refusesAnUnknownDocumentName() async {
        let server = Server(Self.served())
        let store = Self.store(server)

        #expect(await store.catalogue(languages: ["../secrets"]) == nil)
        #expect(await store.catalogue(languages: ["ja"]) == nil)
        #expect(await server.calls.isEmpty)
    }

    // MARK: - La relecture

    @Test("une copie récente ne se relit pas ; passé sa durée, elle répond encore et se relit pour la fois suivante")
    func revalidatesAnAgedCopyInTheBackground() async throws {
        let clock = Clock()
        let server = Server(Self.served())
        let store = Self.store(server, clock: clock)
        _ = await store.catalogue(languages: ["fr"])

        clock.advance(StickerCatalogueStore.lifetime - 1)
        _ = await store.catalogue(languages: ["fr"])
        #expect(await server.count(of: "core") == 1)

        await server.serve("core", Self.core(["tkt", "omg", "ltb"]))
        clock.advance(2)
        let aged = try #require(await store.catalogue(languages: ["fr"]))
        #expect(aged.core.stickers.count == 2)

        try await Self.eventually {
            let core = await server.count(of: "core")
            let french = await server.count(of: "fr")
            return core == 2 && french == 2
        }
        try await Self.eventually { await store.catalogue(languages: ["fr"])?.core.stickers.count == 3 }
    }

    @Test("une copie ancienne que le réseau ne relit pas reste en place")
    func keepsTheCopyWhenTheNetworkFails() async throws {
        let clock = Clock()
        let server = Server(Self.served())
        let store = Self.store(server, clock: clock)
        _ = await store.catalogue(languages: ["fr"])
        await server.serve("core", nil)
        await server.serve("fr", nil)
        clock.advance(StickerCatalogueStore.lifetime + 1)

        #expect(await store.catalogue(languages: ["fr"])?.core.stickers.count == 2)
        try await Self.eventually { await server.count(of: "core") == 2 }
        #expect(await store.catalogue(languages: ["fr"])?.core.stickers.count == 2)
    }

    @Test("deux demandes simultanées partagent une requête par document")
    func sharesOneFetchPerDocument() async throws {
        let server = Server(["core": Self.core(["tkt"])], gated: true)
        let store = Self.store(server)

        let first = Task { await store.catalogue(languages: []) }
        try await Task.sleep(for: .milliseconds(80))
        let second = Task { await store.catalogue(languages: []) }
        try await Task.sleep(for: .milliseconds(80))
        await server.release()

        #expect(await first.value != nil)
        #expect(await second.value == first.value)
        #expect(await server.count(of: "core") == 1)
    }

    // MARK: - Un fichier qu'on ne sait pas lire

    @Test("un noyau d'une version inconnue ne remplace pas la copie")
    func refusesAnUnknownVersion() async throws {
        let clock = Clock()
        let server = Server(Self.served())
        let store = Self.store(server, clock: clock)
        _ = await store.catalogue(languages: ["fr"])
        await server.serve("core", Self.core(["ltb"], version: 2))
        clock.advance(StickerCatalogueStore.lifetime + 1)

        _ = await store.catalogue(languages: ["fr"])
        try await Self.eventually { await server.count(of: "core") == 2 }

        #expect(await store.catalogue(languages: ["fr"])?.core.stickers.map(\.id) == ["fait-main.tkt", "fait-main.omg"])
    }

    @Test("un document servi sous une autre langue que celle demandée ne s'écrit pas")
    func refusesADocumentOfAnotherLanguage() async {
        let directory = Self.freshDirectory()
        let server = Server(["core": Self.core(["tkt"]), "es": Self.language("en")])
        let store = Self.store(server, directory: directory)

        #expect(await store.catalogue(languages: ["es"]) == nil)
        #expect(!FileManager.default.fileExists(atPath: directory.appendingPathComponent("es.json").path))
        #expect(FileManager.default.fileExists(atPath: directory.appendingPathComponent("core.json").path))
    }

    @Test("un fichier illisible ne s'écrit pas")
    func refusesAnUnreadableFile() async {
        let directory = Self.freshDirectory()
        let server = Server(["core": Data("<html>503</html>".utf8)])
        let store = Self.store(server, directory: directory)

        #expect(await store.catalogue(languages: []) == nil)
        #expect(!FileManager.default.fileExists(atPath: directory.appendingPathComponent("core.json").path))
    }

    // MARK: - L'index

    @Test("l'index de recherche se bâtit sur le catalogue lu, et se garde tant qu'aucune copie ne change")
    func buildsAndKeepsTheSearchIndex() async throws {
        let server = Server(Self.served())
        let store = Self.store(server)

        let index = try #require(await store.searchIndex(languages: ["fr"]))
        _ = await store.searchIndex(languages: ["fr"])

        #expect(index.languages == ["fr"])
        #expect(index.search("tk").map(\.entry.id) == ["fait-main.tkt"])
        #expect(index.suggestions(for: "youpi").count == 2)
        #expect(await server.calls.count == 2)
    }

    @Test("sans catalogue, pas d'index")
    func hasNoIndexWithoutACatalogue() async {
        let store = Self.store(Server([:]))

        #expect(await store.searchIndex(languages: ["fr"]) == nil)
    }

    // MARK: - Attendre un effet d'arrière-plan

    private static func eventually(_ condition: @Sendable () async -> Bool) async throws {
        for _ in 0..<100 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        Issue.record("l'effet attendu n'est jamais arrivé")
    }
}
