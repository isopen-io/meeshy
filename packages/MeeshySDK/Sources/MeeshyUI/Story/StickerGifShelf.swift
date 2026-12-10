import SwiftUI
import Combine
import MeeshySDK

// MARK: - La puce GIF de la vue Stickers (#22998, #22991, décision #22989)

/// **Ce que l'hôte remet à la vue pour servir la puce GIF.** Sans cette
/// injection — `/integrations` n'a pas servi de clé KLIPY à iOS —, la puce
/// n'existe pas (loi 4 : absente, jamais grisée).
public struct StickerGifShelf {
    public let search: any KlipySearching
    /// La conversation est chiffrée de bout en bout : KLIPY verra l'adresse IP de celui qui cherche.
    public let endToEnd: Bool
    public let onPick: (KlipyMedia) -> Void

    public init(search: any KlipySearching, endToEnd: Bool, onPick: @escaping (KlipyMedia) -> Void) {
        self.search = search
        self.endToEnd = endToEnd
        self.onPick = onPick
    }

    /// L'invite que les conditions de KLIPY imposent, mot pour mot, dans toutes les langues.
    public static let searchPrompt = "Search KLIPY"

    /// Ce que la puce dit d'abord dans une conversation chiffrée de bout en bout.
    public var privacyNotice: String? {
        guard endToEnd else { return nil }
        return String(localized: "sticker.gif.e2ee.notice",
                      defaultValue: "Cette conversation est chiffrée de bout en bout, mais KLIPY verra votre adresse IP quand vous cherchez un GIF.",
                      bundle: .module)
    }
}

private struct StickerGifShelfKey: EnvironmentKey {
    static let defaultValue: StickerGifShelf? = nil
}

extension EnvironmentValues {
    public var stickerGifShelf: StickerGifShelf? {
        get { self[StickerGifShelfKey.self] }
        set { self[StickerGifShelfKey.self] = newValue }
    }
}

extension View {
    public func stickerGifShelfProvided(_ shelf: StickerGifShelf?) -> some View {
        environment(\.stickerGifShelf, shelf)
    }
}

// MARK: - Le fil de la puce

/// **Les tendances ou la recherche, page par page, dans l'ordre du fournisseur**
/// (ses conditions interdisent de réordonner). Une réponse arrivée après une
/// nouvelle requête est ignorée.
@MainActor
public final class StickerGifFeed: ObservableObject {
    nonisolated deinit {}
    public enum State: Equatable { case idle, loading, loaded, empty, failed }

    @Published public private(set) var items: [KlipyMedia] = []
    @Published public private(set) var state: State = .idle

    private let shelf: StickerGifShelf
    private var query = ""
    private var kind: KlipyKind = .gifs
    private var page = 0
    private var hasNext = false
    private var generation = 0
    private var loadingMore = false

    public init(shelf: StickerGifShelf) {
        self.shelf = shelf
    }

    public func load(query: String, kind: KlipyKind) async {
        generation += 1
        let mine = generation
        self.query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        self.kind = kind
        if items.isEmpty { state = .loading }
        do {
            let served = try await fetch(page: 1)
            guard mine == generation else { return }
            items = served.items
            page = served.page
            hasNext = served.hasNext
            state = served.items.isEmpty ? .empty : .loaded
        } catch {
            guard mine == generation else { return }
            items = []
            hasNext = false
            state = .failed
        }
    }

    public func loadMore() async {
        guard hasNext, !loadingMore, state == .loaded else { return }
        loadingMore = true
        defer { loadingMore = false }
        let mine = generation
        guard let served = try? await fetch(page: page + 1), mine == generation else { return }
        let known = Set(items.map(\.id))
        items += served.items.filter { !known.contains($0.id) }
        page = served.page
        hasNext = served.hasNext
    }

    /// Le choix part vers l'hôte ; le signalement d'envoi que KLIPY exige suit, sans rien retenir.
    public func pick(_ media: KlipyMedia, query: String) async {
        shelf.onPick(media)
        await shelf.search.reportShare(media, query: query.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    private func fetch(page: Int) async throws -> KlipyPage {
        query.isEmpty
            ? try await shelf.search.trending(kind, page: page)
            : try await shelf.search.search(kind, query: query, page: page)
    }
}
