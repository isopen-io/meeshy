import Foundation

/// Ce qui résout une référence de sticker en ce qu'elle dessine.
public protocol StickerRefLoading: Sendable {
    /// Ce que l'appareil sait DÉJÀ dessiner, sans réseau : `nil` dès qu'une pièce manque. C'est la première
    /// lecture d'une vue, pour qu'un sticker déjà vu se peigne sans attendre.
    func storedArtwork(for ref: StickerReference, prism: [String]) async -> StickerRefArtwork?

    /// Ce que la référence dessine : de l'appareil d'abord, du réseau sinon. Jamais d'erreur : ce qui ne se lit
    /// pas rend le repli (`StickerRefArtwork.unavailable`).
    func artwork(for ref: StickerReference, prism: [String]) async -> StickerRefArtwork
}

/// **La lecture d'un sticker par sa référence, pour une vue (#23147).** Elle assemble les magasins existants —
/// manifestes (`StickerPackRevisionStore`), actifs par empreinte (`StickerAssetStore`), bibliothèque
/// (`UserStickerStore`), médias de fournisseur résolus chez le lecteur (`KlipyRefResolver`) — et la résolution
/// pure (`StickerRefResolution`). Elle ne garde rien elle-même : chaque magasin a son cache, borné et vérifié.
public struct StickerRefLoader: StickerRefLoading {
    public static let shared = StickerRefLoader()

    private let revisions: any StickerPackRevisionStoreProviding
    private let assets: any StickerAssetStoreProviding
    private let userStickers: any UserStickerReading
    private let providerMedia: any ProviderMediaResolving

    public init(revisions: any StickerPackRevisionStoreProviding = StickerPackRevisionStore.shared,
                assets: any StickerAssetStoreProviding = StickerAssetStore.shared,
                userStickers: any UserStickerReading = UserStickerStore.shared,
                providerMedia: any ProviderMediaResolving = KlipyRefResolver.shared) {
        self.revisions = revisions
        self.assets = assets
        self.userStickers = userStickers
        self.providerMedia = providerMedia
    }

    public func storedArtwork(for ref: StickerReference, prism: [String]) async -> StickerRefArtwork? {
        switch ref {
        case .emoji:
            return Self.immediate(ref)
        case .provider(let media):
            return await providerMedia.storedMedia(for: media).map { StickerRefArtwork.providerMedia(media, $0) }
        case .user(let user):
            return await userStickers.storedData(for: user.id).map(StickerRefArtwork.image)
        case .pack(let pack):
            guard let key = StickerPackRevisionKey(citedBy: pack),
                  let revision = await revisions.storedRevision(key) else { return nil }
            guard let resolved = StickerRefResolution.packItem(pack, in: revision, prism: prism) else {
                return .unavailable(.of(ref))
            }
            return assets.storedData(for: resolved.variant).map { Self.packArtwork(resolved, data: $0) }
        }
    }

    public func artwork(for ref: StickerReference, prism: [String]) async -> StickerRefArtwork {
        if let stored = await storedArtwork(for: ref, prism: prism) { return stored }
        switch ref {
        case .emoji:
            return Self.immediate(ref)
        case .provider(let media):
            switch await providerMedia.media(for: media) {
            case .data(let data): return .providerMedia(media, data)
            case .missing: return .providerMissing(media)
            }
        case .user(let user):
            guard let data = try? await userStickers.data(for: user.id) else { return .unavailable(.of(ref)) }
            return .image(data)
        case .pack(let pack):
            guard let key = StickerPackRevisionKey(citedBy: pack),
                  let revision = try? await revisions.revision(key),
                  let resolved = StickerRefResolution.packItem(pack, in: revision, prism: prism)
            else { return .unavailable(.of(ref)) }
            guard let data = try? await assets.data(for: resolved.variant) else {
                return .unavailable(StickerRefFallback(alt: pack.alt, title: resolved.title))
            }
            return Self.packArtwork(resolved, data: data)
        }
    }

    /// Ce qui se dessine sans rien lire : le glyphe d'un emoji, la carte d'un média de fournisseur.
    private static func immediate(_ ref: StickerReference) -> StickerRefArtwork {
        switch ref {
        case .emoji(let emoji): emoji.glyph.isEmpty ? .unavailable(.of(ref)) : .glyph(emoji.glyph)
        case .provider(let media): .provider(media)
        case .pack, .user: .unavailable(.of(ref))
        }
    }

    private static func packArtwork(_ resolved: StickerRefResolution.PackItem, data: Data) -> StickerRefArtwork {
        .pack(StickerPackArtwork(format: resolved.variant.format, sha256: resolved.variant.sha256, data: data,
                                 texts: resolved.texts, gauges: resolved.gauges, title: resolved.title))
    }
}
