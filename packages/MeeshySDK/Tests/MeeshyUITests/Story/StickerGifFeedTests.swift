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

        func fail() { failing = true }
        func serve(_ key: String, _ page: KlipyPage) { pages[key] = page }

        func trending(_ kind: KlipyKind, page: Int) async throws -> KlipyPage {
            try answer("trending:\(kind.rawValue):\(page)")
        }

        func search(_ kind: KlipyKind, query: String, page: Int) async throws -> KlipyPage {
            try answer("search:\(kind.rawValue):\(query):\(page)")
        }

        func reportShare(_ media: KlipyMedia, query: String?) async { shared.append((media.id, query)) }

        private func answer(_ key: String) throws -> KlipyPage {
            calls.append(key)
            if failing { throw KlipyError.status(500) }
            return pages[key] ?? KlipyPage(items: [], page: 1, hasNext: false)
        }
    }

    private func shelf(_ provider: Provider, endToEnd: Bool = false, picked: @escaping (KlipyMedia) -> Void = { _ in }) -> StickerGifShelf {
        StickerGifShelf(search: provider, endToEnd: endToEnd, onPick: picked)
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

    @Test("dans une conversation chiffrée de bout en bout, la puce dit que KLIPY verra l'adresse IP")
    func endToEndNotice() {
        let provider = Provider()
        #expect(shelf(provider, endToEnd: true).privacyNotice != nil)
        #expect(shelf(provider, endToEnd: false).privacyNotice == nil)
    }

    @Test("l'invite de recherche est celle que KLIPY exige")
    func searchPrompt() {
        #expect(StickerGifShelf.searchPrompt == "Search KLIPY")
    }
}
