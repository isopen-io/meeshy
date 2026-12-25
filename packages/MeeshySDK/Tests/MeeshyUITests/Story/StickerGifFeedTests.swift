import Foundation
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("La puce GIF de la vue Stickers : KLIPY en direct (#22998, #22991)")
@MainActor
struct StickerGifFeedTests {

    private static func media(_ id: String, kind: KlipyKind = .gifs) -> KlipyMedia {
        let rendition = KlipyRendition(url: URL(string: "https://static.klipy.com/\(id).gif")!, width: 200, height: 150)
        return KlipyMedia(id: id, kind: kind, title: id, preview: rendition, full: rendition)
    }

    private actor Provider: KlipySearching {
        private(set) var calls: [String] = []
        private(set) var shared: [(String, String?)] = []
        var failing = false
        var pages: [String: KlipyPage] = [:]

        /// Joué pendant que le fournisseur répond.
        private var meanwhile: (@MainActor @Sendable () async -> Void)?

        func fail() { failing = true }
        func duringTheNextAnswer(_ act: @escaping @MainActor @Sendable () async -> Void) { meanwhile = act }
        func serve(_ key: String, _ page: KlipyPage) { pages[key] = page }

        func trending(_ kind: KlipyKind, page: Int) async throws -> KlipyPage {
            try await answer("trending:\(kind.rawValue):\(page)")
        }

        func search(_ kind: KlipyKind, query: String, page: Int) async throws -> KlipyPage {
            try await answer("search:\(kind.rawValue):\(query):\(page)")
        }

        func reportShare(_ media: KlipyMedia, query: String?) async { shared.append((media.id, query)) }

        private func answer(_ key: String) async throws -> KlipyPage {
            calls.append(key)
            if let act = meanwhile {
                meanwhile = nil
                await act()
            }
            if failing { throw KlipyError.status(500) }
            return pages[key] ?? KlipyPage(items: [], page: 1, hasNext: false)
        }
    }

    private func shelf(_ provider: Provider, picked: @escaping (KlipyMedia) -> Void = { _ in }) -> StickerGifShelf {
        StickerGifShelf(search: provider, onPick: picked)
    }

    @Test("sans requête, la puce montre les tendances de KLIPY")
    func emptyQueryShowsTrending() async {
        let provider = Provider()
        await provider.serve("trending:gifs:1", KlipyPage(items: [Self.media("a")], page: 1, hasNext: true))
        let feed = StickerGifFeed(shelf: shelf(provider))
        await feed.load(query: "  ", kind: .gifs)
        #expect(feed.items.map(\.id) == ["a"])
        #expect(feed.state == .loaded)
        #expect(await provider.calls == ["trending:gifs:1"])
    }

    @Test("une requête cherche les stickers KLIPY quand la bascule est sur Stickers")
    func queryShowsSearch() async {
        let provider = Provider()
        await provider.serve("search:stickers:chat:1", KlipyPage(items: [Self.media("s", kind: .stickers)], page: 1, hasNext: false))
        let feed = StickerGifFeed(shelf: shelf(provider))
        await feed.load(query: "chat", kind: .stickers)
        #expect(feed.items.map(\.id) == ["s"])
    }

    @Test("la page suivante s'ajoute sans réordonner")
    func nextPageAppends() async {
        let provider = Provider()
        await provider.serve("trending:gifs:1", KlipyPage(items: [Self.media("a"), Self.media("b")], page: 1, hasNext: true))
        await provider.serve("trending:gifs:2", KlipyPage(items: [Self.media("b"), Self.media("c")], page: 2, hasNext: false))
        let feed = StickerGifFeed(shelf: shelf(provider))
        await feed.load(query: "", kind: .gifs)
        await feed.loadMore()
        #expect(feed.items.map(\.id) == ["a", "b", "c"])
        await feed.loadMore()
        #expect(await provider.calls.count == 2)
    }

    @Test("le bas de l'ancienne grille, atteint pendant une nouvelle recherche, ne saute aucune page")
    func reachingTheEndDuringANewSearchSkipsNothing() async {
        let provider = Provider()
        await provider.serve("trending:gifs:1", KlipyPage(items: [Self.media("a")], page: 1, hasNext: true))
        await provider.serve("search:gifs:chat:1", KlipyPage(items: [Self.media("b")], page: 1, hasNext: true))
        await provider.serve("search:gifs:chat:2", KlipyPage(items: [Self.media("c")], page: 2, hasNext: false))
        let feed = StickerGifFeed(shelf: shelf(provider))
        await feed.load(query: "", kind: .gifs)
        await provider.duringTheNextAnswer { await feed.loadMore() }
        await feed.load(query: "chat", kind: .gifs)
        #expect(await provider.calls == ["trending:gifs:1", "search:gifs:chat:1"])
        await feed.loadMore()
        #expect(feed.items.map(\.id) == ["b", "c"])
    }

    @Test("le fournisseur injoignable dessine l'état d'erreur, pas une grille vide")
    func failureIsDrawn() async {
        let provider = Provider()
        await provider.fail()
        let feed = StickerGifFeed(shelf: shelf(provider))
        await feed.load(query: "", kind: .gifs)
        #expect(feed.state == .failed)
        #expect(feed.items.isEmpty)
    }

    @Test("une réponse vide dessine l'état vide")
    func emptyIsDrawn() async {
        let feed = StickerGifFeed(shelf: shelf(Provider()))
        await feed.load(query: "zzz", kind: .gifs)
        #expect(feed.state == .empty)
    }

    @Test("choisir un GIF le remet à l'hôte et signale l'envoi à KLIPY avec la requête")
    func pickReportsShare() async {
        let provider = Provider()
        var picked: [String] = []
        let feed = StickerGifFeed(shelf: shelf(provider) { picked.append($0.id) })
        await feed.pick(Self.media("a"), query: " chat ")
        #expect(picked == ["a"])
        let shared = await provider.shared
        #expect(shared.map(\.0) == ["a"])
        #expect(shared.first?.1 == "chat")
    }

    @Test("la puce ne porte aucun avertissement d'adresse IP : les conditions d'utilisation le disent (#23190)")
    func noInAppIPNotice() throws {
        let story = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("../Sources/MeeshyUI").standardized
        let sources = try ["Story/StickerGifShelf.swift", "Story/StickerGifContent.swift"].map {
            try String(contentsOf: story.appendingPathComponent($0), encoding: .utf8)
        }
        for source in sources {
            #expect(!source.contains("privacyNotice"))
            #expect(!source.contains("sticker.gif.e2ee.notice"))
            #expect(!source.contains("endToEnd"))
        }
        let catalogue = try String(contentsOf: story.appendingPathComponent("Resources/Localizable.xcstrings"), encoding: .utf8)
        #expect(!catalogue.contains("\"sticker.gif.e2ee.notice\""))
        #expect(catalogue.contains("\"sticker.gif.poweredBy\""))
        #expect(sources[1].contains("sticker.gif.poweredBy"))
    }

    @Test("l'invite de recherche est celle que KLIPY exige")
    func searchPrompt() {
        #expect(StickerGifShelf.searchPrompt == "Search KLIPY")
    }
}
