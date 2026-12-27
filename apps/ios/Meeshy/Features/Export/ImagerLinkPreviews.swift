import UIKit
import MeeshySDK

/// L'aperçu d'un lien tel que l'atelier l'a en main : ses mots, son image, le
/// contenu Meeshy qu'il désigne, et s'il reste quelque chose à attendre.
nonisolated struct ImagerLinkGlimpse {
    let address: String
    let preview: ImagerLinkPreview?
    let picture: CGImage?
    /// Plus rien n'arrivera : tout est là, ou le site ne donne pas d'aperçu.
    let settled: Bool
    /// Le contenu Meeshy PUBLIC que le lien désigne — `nil` : un site externe, ou un contenu réservé.
    var content: ImagerContentFace?
    var avatar: CGImage?

    static func awaited(_ address: String) -> ImagerLinkGlimpse {
        ImagerLinkGlimpse(address: address, preview: nil, picture: nil, settled: false)
    }

    /// Rien de plus que l'adresse, et rien à attendre.
    static func bare(_ address: String) -> ImagerLinkGlimpse {
        ImagerLinkGlimpse(address: address, preview: nil, picture: nil, settled: true)
    }

    var media: MessageCardMedia? {
        picture.map {
            MessageCardMedia(id: MessageCardWebLink.mediaID, kind: .image, aspect: Double($0.width) / Double(max(1, $0.height)))
        }
    }

    /// Ce qui repeint la carte : une autre adresse, des mots, un contenu ou une image arrivés.
    var key: String {
        let face = content.map { "\($0.kind.rawValue)~\($0.author ?? "")~\($0.text ?? "")~\($0.likes)~\($0.bookmarks)" } ?? ""
        return "\(address)|\(preview?.title ?? "")|\(preview?.description ?? "")|\(face)|\(picture == nil ? 0 : 1)\(avatar == nil ? 0 : 1)"
    }
}

/// - Parameter isEndToEndEncrypted: le lien vient d'un échange chiffré de bout en
///   bout — sans défaut : chaque appelant répond. Un site externe n'est alors
///   JAMAIS interrogé ; un contenu Meeshy garde sa carte (#26089).
@MainActor
protocol ImagerLinkPreviewProviding {
    /// Ce qui est déjà en mémoire — jamais une attente.
    func known(_ address: String, isEndToEndEncrypted: Bool) -> ImagerLinkGlimpse
    func resolved(_ address: String, isEndToEndEncrypted: Bool) async -> ImagerLinkGlimpse
}

/// Les aperçus des sites externes : le magasin que les bulles emploient déjà.
@MainActor
protocol ImagerSitePreviewProviding {
    func metadata(for urlString: String) -> LinkMetadata?
    func resolvedMetadata(for urlString: String, reading: LinkPreviewReading) async -> LinkMetadata?
}

extension LinkPreviewStore: ImagerSitePreviewProviding {}

/// Un contenu Meeshy se lit dans la carte de la conversation (`ContentCardStore`),
/// un site externe dans `LinkPreviewStore` : la mémoire à l'ouverture, le réseau
/// après la première peinture. Seul un contenu PUBLIC se peint.
struct ImagerLinkPreviews: ImagerLinkPreviewProviding {
    private static let maxPixels: CGFloat = 1080
    private static let avatarPixels: CGFloat = 168

    private let cards: ContentCardStoreProviding
    private let sites: ImagerSitePreviewProviding
    /// La préférence « Aperçu des liens ».
    private let readsSites: @MainActor () -> Bool

    init(cards: ContentCardStoreProviding = ContentCardStore.shared,
         sites: ImagerSitePreviewProviding = LinkPreviewStore.shared,
         readsSites: @escaping @MainActor () -> Bool = { UserPreferencesManager.shared.message.linkPreviewEnabled }) {
        self.cards = cards
        self.sites = sites
        self.readsSites = readsSites
    }

    func known(_ address: String, isEndToEndEncrypted: Bool) -> ImagerLinkGlimpse {
        guard let target = ContentLinkTarget.parse(address) else {
            return knownSite(address, isEndToEndEncrypted: isEndToEndEncrypted)
        }
        switch cards.cached(target) {
        case let .fresh(resolution, _): return knownContent(resolution, address: address, isFresh: true, isEndToEndEncrypted: isEndToEndEncrypted)
        case let .stale(resolution, _): return knownContent(resolution, address: address, isFresh: false, isEndToEndEncrypted: isEndToEndEncrypted)
        case .expired, .empty: return .awaited(address)
        }
    }

    func resolved(_ address: String, isEndToEndEncrypted: Bool) async -> ImagerLinkGlimpse {
        guard let target = ContentLinkTarget.parse(address) else {
            return await resolvedSite(address, isEndToEndEncrypted: isEndToEndEncrypted)
        }
        switch await cards.refresh(target) {
        case .card(let card): return await painted(card, address: address)
        case .unavailable: return .bare(address)
        case .notContent: return await resolvedSite(address, isEndToEndEncrypted: isEndToEndEncrypted)
        case .failed:
            switch cards.cached(target) {
            case let .fresh(.card(card), _), let .stale(.card(card), _): return await painted(card, address: address)
            default: return .bare(address)
            }
        }
    }

    // MARK: - Contenu Meeshy

    private func knownContent(_ resolution: ContentCardResolution, address: String, isFresh: Bool, isEndToEndEncrypted: Bool) -> ImagerLinkGlimpse {
        switch resolution {
        case .card(let card):
            guard let face = Self.face(card) else { return isFresh ? .bare(address) : .awaited(address) }
            let picture = card.media?.imageURL.flatMap { Self.held($0, maxPixels: Self.maxPixels) }
            let avatar = card.author.avatarURL.flatMap { Self.held($0, maxPixels: Self.avatarPixels) }
            let whole = (picture != nil || card.media?.imageURL == nil) && (avatar != nil || card.author.avatarURL == nil)
            return Self.glimpse(address, face: face, picture: picture, avatar: avatar, settled: isFresh && whole)
        case .notContent: return knownSite(address, isEndToEndEncrypted: isEndToEndEncrypted)
        case .unavailable: return .bare(address)
        case .failed: return .awaited(address)
        }
    }

    private func painted(_ card: ContentCard, address: String) async -> ImagerLinkGlimpse {
        guard let face = Self.face(card) else { return .bare(address) }
        let picture = await Self.read(card.media?.imageURL, maxPixels: Self.maxPixels)
        let avatar = await Self.read(card.author.avatarURL, maxPixels: Self.avatarPixels)
        return Self.glimpse(address, face: face, picture: picture, avatar: avatar, settled: true)
    }

    private static func face(_ card: ContentCard) -> ImagerContentFace? {
        ImagerContentFace(card, word: ContentLinkCardCopy.kind(card.kind))
    }

    private static func glimpse(_ address: String, face: ImagerContentFace, picture: CGImage?, avatar: CGImage?, settled: Bool) -> ImagerLinkGlimpse {
        ImagerLinkGlimpse(address: address, preview: ImagerLinkPreview(title: face.author, description: face.text),
                          picture: picture, settled: settled, content: face, avatar: avatar)
    }

    // MARK: - Site externe

    private func mayRead(isEndToEndEncrypted: Bool) -> Bool { !isEndToEndEncrypted && readsSites() }

    private func knownSite(_ address: String, isEndToEndEncrypted: Bool) -> ImagerLinkGlimpse {
        guard mayRead(isEndToEndEncrypted: isEndToEndEncrypted) else { return .bare(address) }
        guard let metadata = sites.metadata(for: address) else { return .awaited(address) }
        let picture = Self.imageAddress(metadata).flatMap { Self.held($0, maxPixels: Self.maxPixels) }
        return Self.glimpse(address, metadata: metadata, picture: picture,
                            settled: picture != nil || Self.imageAddress(metadata) == nil)
    }

    private func resolvedSite(_ address: String, isEndToEndEncrypted: Bool) async -> ImagerLinkGlimpse {
        guard mayRead(isEndToEndEncrypted: isEndToEndEncrypted),
              let metadata = await sites.resolvedMetadata(for: address, reading: .throughMeeshy) else { return .bare(address) }
        let picture = await Self.read(Self.imageAddress(metadata), maxPixels: Self.maxPixels)
        return Self.glimpse(address, metadata: metadata, picture: picture, settled: true)
    }

    private static func glimpse(_ address: String, metadata: LinkMetadata, picture: CGImage?, settled: Bool) -> ImagerLinkGlimpse {
        ImagerLinkGlimpse(address: address, preview: ImagerLinkPreview(title: metadata.title, description: metadata.description),
                          picture: picture, settled: settled)
    }

    private static func imageAddress(_ metadata: LinkMetadata) -> String? {
        metadata.imageURL.flatMap { $0.isEmpty ? nil : $0 }
    }

    // MARK: - Pixels

    private static func held(_ url: String, maxPixels: CGFloat) -> CGImage? {
        DiskCacheStore.cachedImage(for: MessageCardMediaLoader.resolved(url), maxPixelSize: maxPixels)?.cgImage
    }

    private static func read(_ url: String?, maxPixels: CGFloat) async -> CGImage? {
        guard let url, !url.isEmpty else { return nil }
        return await CacheCoordinator.shared.images.image(for: MessageCardMediaLoader.resolved(url), maxPixelSize: maxPixels)?.cgImage
    }
}

/// **UN EXPORT N'ATTEND L'APERÇU D'UN LIEN QUE DEUX SECONDES** — LOI PURE.
/// Le lien laissé dans le texte n'a rien à attendre : la carte ne montre pas
/// son aperçu.
nonisolated enum ImagerLinkGate {
    static let patience: Duration = .seconds(2)

    static func holds(form: ImagerLinkForm?, settled: Bool, waived: Bool) -> Bool {
        guard let form, form != .text else { return false }
        return !settled && !waived
    }
}
