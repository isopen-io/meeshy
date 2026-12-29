import UIKit
import MeeshySDK
import MeeshyUI

/// **Ce que l'app lit d'une publication posée sur une scène** (#26806) : la
/// carte que la bulle connaît déjà (`ContentCardStore`), cache d'abord, sous
/// l'audience du lecteur, et sa couverture par le cache des images.
///
/// Lire une carte n'est pas voir la publication : rien ici ne compte. Les
/// lecteurs comptent l'impression (`SceneContentReach`).
@MainActor
final class SceneContentCardProvider: SceneContentCardProviding {
    nonisolated deinit {}

    static let shared = SceneContentCardProvider()

    /// Le grand côté d'une couverture : la carte n'en montre pas plus.
    static let coverPixels: CGFloat = 924
    /// Une lecture qui vient d'échouer ne se retente pas à chaque scène montée.
    static let restAfterFailure: TimeInterval = 15

    private let cards: ContentCardStoreProviding
    private let links: TrackedLinkResolving
    private let covers: SceneContentCovering
    private let pageTitle: @MainActor (String) async -> String?
    private let now: @MainActor () -> Date
    private var reading: [SceneContentRef: Task<ContentCardResolution, Never>] = [:]
    private var failures: [SceneContentRef: Date] = [:]

    init(cards: ContentCardStoreProviding = ContentCardStore.shared,
         links: TrackedLinkResolving = TrackedLinkService.shared,
         covers: SceneContentCovering = SceneContentCovers.shared,
         pageTitle: @escaping @MainActor (String) async -> String? = {
             await LinkPreviewStore.shared.resolvedMetadata(for: $0)?.title
         },
         now: @escaping @MainActor () -> Date = { Date() }) {
        self.cards = cards
        self.links = links
        self.covers = covers
        self.pageTitle = pageTitle
        self.now = now
    }

    // MARK: - La face

    func title(of kind: PostType) -> String { ContentLinkCardCopy.kind(kind) }

    func remembered(_ ref: SceneContentRef) -> SceneContentCardFace? {
        held(ref).flatMap { drawn($0.resolution, ref: ref) }
    }

    /// La publication si l'appareil la connaît, et si elle est encore fraîche.
    private func held(_ ref: SceneContentRef) -> (resolution: ContentCardResolution, isFresh: Bool)? {
        switch cards.cached(ref.target) {
        case .fresh(let resolution, _): return (resolution, true)
        case .stale(let resolution, _): return (resolution, false)
        case .expired, .empty: return nil
        }
    }

    private func drawn(_ resolution: ContentCardResolution, ref: SceneContentRef) -> SceneContentCardFace? {
        switch resolution {
        case .card(let card):
            return SceneContentCardFace(card: card, kindTitle: title(of: card.kind), cover: covers.held(for: card))
        case .unavailable, .notContent:
            return SceneContentCardFace(state: .unavailable, kind: ref.type, kindTitle: title(of: ref.type))
        case .failed:
            return nil
        }
    }

    /// Une panne ne retire rien : la carte garde ce qu'elle montrait.
    func refresh(_ ref: SceneContentRef, show: @escaping @MainActor (SceneContentCardFace) -> Void) async {
        guard let learned = await learn(ref), !Task.isCancelled else { return }
        if let face = drawn(learned, ref: ref) { show(face) }
        guard case .card(let card) = learned, await covers.load(for: card), !Task.isCancelled,
              let face = drawn(learned, ref: ref) else { return }
        show(face)
    }

    private func learn(_ ref: SceneContentRef) async -> ContentCardResolution? {
        let known = held(ref)
        if let known, known.isFresh { return known.resolution }
        if let failed = failures[ref], now().timeIntervalSince(failed) < Self.restAfterFailure { return known?.resolution }
        let served = await read(ref)
        guard case .failed = served else {
            failures[ref] = nil
            return served
        }
        failures[ref] = now()
        return known?.resolution
    }

    /// Une seule lecture à la fois : la même carte vit souvent sur plusieurs couches.
    private func read(_ ref: SceneContentRef) async -> ContentCardResolution {
        if let ongoing = reading[ref] { return await ongoing.value }
        let task = Task { [cards] in await cards.refresh(ref.target) }
        reading[ref] = task
        defer { reading[ref] = nil }
        return await task.value
    }

    // MARK: - Ce qu'une adresse annonce

    func facts(about url: URL) async -> SceneLinkFacts {
        switch ContentLinkTarget.parse(url.absoluteString) {
        case .content?:
            return SceneLinkFacts(publication: SceneContentRef(link: url.absoluteString))
        case .tracked(let token)?:
            guard let resolved = try? await links.resolve(token: token),
                  let content = ContentLinkTarget.trackedContent(of: resolved) else { return .none }
            return SceneLinkFacts(publication: SceneContentRef(postId: content.postId, type: content.type ?? .post))
        case nil:
            return SceneLinkFacts(title: await pageTitle(url.absoluteString))
        }
    }
}

// MARK: - La couverture

/// La couverture d'une publication : ce qui est déjà décodé, et ce qu'il faut lire.
@MainActor
protocol SceneContentCovering: AnyObject {
    func held(for card: ContentCard) -> UIImage?
    /// `true` : une meilleure couverture vient d'arriver, et `held` la rend.
    func load(for card: ContentCard) async -> Bool
}

/// **La couverture d'une carte** : l'image du premier média, ou la scène
/// arrêtée de la publication. Un texte ou un son n'en ont pas : la carte
/// garde l'icône de son type.
@MainActor
final class SceneContentCovers: SceneContentCovering {
    nonisolated deinit {}

    static let shared = SceneContentCovers()

    private static let sceneTile = CGSize(width: 308, height: 548)
    private static let sceneScale: CGFloat = 2

    private let images: @MainActor (String) async -> UIImage?
    private let memory: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 24
        cache.totalCostLimit = 32 * 1024 * 1024
        return cache
    }()

    init(images: @escaping @MainActor (String) async -> UIImage? = { address in
        await CacheCoordinator.shared.images.image(for: MessageCardMediaLoader.resolved(address),
                                                   maxPixelSize: SceneContentCardProvider.coverPixels)
    }) {
        self.images = images
    }

    func held(for card: ContentCard) -> UIImage? {
        if let image = memory.object(forKey: Self.key(card)) { return image }
        guard case .media(let media)? = Self.page(of: card) else { return nil }
        return media.thumbHash.flatMap { UIImage.fromThumbHash($0) }
    }

    func load(for card: ContentCard) async -> Bool {
        guard memory.object(forKey: Self.key(card)) == nil, let image = await cover(of: card) else { return false }
        let pixels = image.size.width * image.scale * image.size.height * image.scale
        memory.setObject(image, forKey: Self.key(card), cost: Int(pixels) * 4)
        return true
    }

    private func cover(of card: ContentCard) async -> UIImage? {
        switch Self.page(of: card) {
        case .media(let media)?:
            guard let address = media.imageURL else { return nil }
            return await images(address)
        case .scene(let index)?:
            guard let scene = card.scene else { return nil }
            return await still(of: scene, at: index)
        case nil:
            return nil
        }
    }

    /// La scène arrêtée, peinte par le composite partagé depuis les vignettes de ses médias, dans la version que ses
    /// autres écrans montrent : l'original, sauf traduction voulue (`ReaderPrism.displayed`).
    private func still(of scene: ContentCard.Scene, at index: Int) async -> UIImage? {
        let slide = StoryItem(id: scene.carrierId, content: scene.content, media: scene.media,
                              storyEffects: StoryEffects(rendering: scene.document, sceneIndex: index),
                              createdAt: scene.createdAt)
            .toRenderableSlide(preferredLanguages: ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .post))
        var loaded: [String: UIImage] = [:]
        for object in slide.effects.mediaObjects ?? [] {
            guard let media = scene.media.first(where: { $0.id == object.postMediaId }),
                  let address = media.thumbnailUrl ?? (media.type == .image ? media.url : nil) else { continue }
            loaded[object.id] = await images(address)
        }
        let floor = scene.media.first { $0.url == slide.mediaURL && slide.mediaURL != nil }
        let background: UIImage?
        if let address = floor?.thumbnailUrl ?? slide.mediaURL {
            background = await images(address)
        } else {
            background = nil
        }
        return SceneThumbnailRenderer.thumbnail(slide: slide, bgImage: background, loadedImages: loaded,
                                                size: Self.sceneTile, scale: Self.sceneScale)
    }

    /// La première page de la carte ; `nil` : rien à montrer d'autre que son type.
    private static func page(of card: ContentCard) -> ContentCard.Page? {
        switch card.visual {
        case .media(let media): return .media(media)
        case .scene(let index): return .scene(index)
        case .slideshow(let pages): return pages.first
        case .none, .sound: return nil
        }
    }

    private static func key(_ card: ContentCard) -> NSString {
        guard case .media(let media)? = page(of: card) else { return "scene|\(card.postId)" as NSString }
        return "media|\(media.imageURL ?? media.id)" as NSString
    }
}
