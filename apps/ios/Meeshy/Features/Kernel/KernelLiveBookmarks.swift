import MeeshySDK
import SwiftUI
import UIKit

/// **Les publications et les communautés gardées, relues en direct** (#26059). Ce qui est servi ne vit qu'ici, en mémoire : ni base, ni cache
/// d'images. L'accueil du Kernel tient cet objet ; le Kernel fermé, tout part avec lui.
@MainActor
final class KernelLiveBookmarks: ObservableObject {
    nonisolated deinit {}

    /// Ce qu'une carte montre, dans la langue du lecteur : l'auteur d'une publication, ou le nom d'une communauté.
    struct Content: Equatable {
        let title: String
        let text: String?
        let type: String
        let imageAddress: String?
    }

    enum Reading {
        /// Sans publication : une communauté, qui n'a pas d'échéance.
        case served(APIPost?, Content)
        case refused(KernelKeptCard)
    }

    typealias Read = @MainActor (String) async -> KernelLivePostReader.Reading
    typealias ReadCommunity = @MainActor (String) async -> KernelLivePostReader.CommunityReading
    typealias ReadImage = @MainActor (String) async -> Data?

    @Published private(set) var readings: [String: Reading] = [:]
    @Published private(set) var images: [String: UIImage] = [:]
    private var inFlight: Set<String> = []
    /// Une carte qui repasse à l'écran ne redemande pas une réponse aussi récente.
    static let freshness: TimeInterval = 60
    private var readAt: [String: Date] = [:]
    /// Lus pour la recherche, sans leur image.
    private var searched: Set<String> = []
    private static let readsAtOnce = 4
    private let readPost: Read
    private let readCommunity: ReadCommunity
    private let readImage: ReadImage
    private let viewer: @MainActor () -> String?
    private let languages: @MainActor (String) -> [String]

    init(readPost: Read? = nil, readCommunity: ReadCommunity? = nil, readImage: ReadImage? = nil,
         viewer: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
         languages: @escaping @MainActor (String) -> [String] = KernelLiveBookmarks.readerLanguages) {
        let reader = KernelLivePostReader()
        self.readPost = readPost ?? { await reader.read(postId: $0) }
        self.readCommunity = readCommunity ?? { await reader.read(communityId: $0) }
        self.readImage = readImage ?? { await reader.image($0) }
        self.viewer = viewer
        self.languages = languages
    }

    static func readerLanguages(_ type: String) -> [String] {
        ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: type.uppercased() == "STORY" ? .story : .post)
    }

    /// Ce que dit la carte à cet instant ; `nil` : la première lecture n'est pas revenue.
    func card(of postId: String, now: Date = Date()) -> KernelKeptCard? {
        switch readings[postId] {
        case .served(let post, _): post.map { KernelLivePostReader.card(of: $0, viewerId: viewer(), now: now) } ?? .shown
        case .refused(let card): card
        case nil: nil
        }
    }

    /// Le contenu, seulement tant que la carte a le droit de le montrer.
    func content(of postId: String, now: Date = Date()) -> Content? {
        guard card(of: postId, now: now) == .shown, case .served(_, let content) = readings[postId] else { return nil }
        return content
    }

    func expiry(of postId: String) -> Date? {
        guard case .served(let post, _) = readings[postId] else { return nil }
        return post?.expiresAt
    }

    /// À l'affichage de la carte : ce qui est lu reste à l'écran pendant la relecture.
    func read(_ postId: String, type: String = "POST", now: @MainActor () -> Date = { Date() }) async {
        if let last = readAt[postId], now().timeIntervalSince(last) < Self.freshness { return }
        guard inFlight.insert(postId).inserted else { return }
        defer { inFlight.remove(postId) }
        let answer = await reading(of: postId, type: type)
        guard !Task.isCancelled else { return }
        switch answer {
        case .refused(.unreachable) where readings[postId] != nil:
            // Une panne ne remplace pas ce qu'on vient de lire.
            return
        case .refused(let card):
            readings[postId] = .refused(card)
            images[postId] = nil
            // Une panne se retente dès que la carte repasse.
            if card != .unreachable { readAt[postId] = now() }
        case .served:
            readings[postId] = answer
            let content = content(of: postId, now: now())
            if content == nil { images[postId] = nil }
            guard images[postId] == nil, let address = content?.imageAddress else { return readAt[postId] = now() }
            // Sans son image, la carte se relit quand elle repasse.
            guard let data = await readImage(address), let image = await Self.small(data),
                  self.content(of: postId, now: now()) != nil else { return }
            images[postId] = image
            readAt[postId] = now()
        }
    }

    /// « Réessayer » : la panne s'efface, la carte se relit.
    func retry(_ postId: String, type: String = "POST") async {
        readings[postId] = nil
        readAt[postId] = nil
        await read(postId, type: type)
    }

    /// Ce que disent ces liens, pour la recherche : seulement ceux que rien n'a encore lus, quelques-uns à la fois. Une carte qui
    /// paraît se relit avec son image. Le Kernel fermé, la suite ne se lit pas.
    func readTexts(of entries: [KernelKeptEntry]) {
        let waiting = entries.compactMap { entry in entry.linkedId.flatMap { id in entry.linkedType.map { (id: id, type: $0) } } }
            .filter { readings[$0.id] == nil && searched.insert($0.id).inserted }
        for lane in 0..<min(Self.readsAtOnce, waiting.count) {
            let links = stride(from: lane, to: waiting.count, by: Self.readsAtOnce).map { waiting[$0] }
            Task { [weak self] in
                for link in links { await self?.readText(link.id, type: link.type) }
            }
        }
    }

    private func readText(_ id: String, type: String) async {
        let answer = await reading(of: id, type: type)
        searched.remove(id)
        if readings[id] == nil { readings[id] = answer }
    }

    /// « Réessayer » de la recherche : ce qui n'a pas répondu se redemande.
    func retryTexts(of entries: [KernelKeptEntry]) {
        for id in entries.compactMap(\.linkedId) {
            if case .refused(.unreachable) = readings[id] { readings[id] = nil }
        }
        readTexts(of: entries)
    }

    private func reading(of id: String, type: String) async -> Reading {
        guard type == KernelCommunityMark.type else {
            return switch await readPost(id) {
            case .served(let post): .served(post, Self.content(of: post, languages: languages(post.type ?? "")))
            case .refused(let card): .refused(card)
            }
        }
        return switch await readCommunity(id) {
        case .served(let community): .served(nil, Self.content(of: community))
        case .refused(let card): .refused(card)
        }
    }

    static func content(of community: APICommunity) -> Content {
        let mark = KernelCommunityMark(community.toCommunity())
        return Content(title: mark.name, text: mark.about, type: KernelCommunityMark.type,
                       imageAddress: [community.avatar, community.banner].compactMap { $0 }.first { !$0.isEmpty })
    }

    static func content(of post: APIPost, languages: [String]) -> Content {
        let served = post.toFeedPost(preferredLanguages: languages)
        let line = served.displayContent.trimmingCharacters(in: .whitespacesAndNewlines)
        let media = served.media.first
        return Content(title: served.author, text: line.isEmpty ? nil : line, type: post.type ?? "POST",
                       imageAddress: media?.thumbnailUrl ?? (media?.type == .image ? media?.url : nil))
    }

    @concurrent nonisolated private static func small(_ data: Data) async -> UIImage? {
        ImageDownsampler.thumbnail(data: data, maxPixelSize: 192, decodeImmediately: true).map { UIImage(cgImage: $0) }
    }
}
