import UIKit
import MeeshySDK

/// L'aperçu d'un lien tel que l'atelier l'a en main : ses mots, son image, et
/// s'il reste quelque chose à attendre.
nonisolated struct ImagerLinkGlimpse: @unchecked Sendable {
    let address: String
    let preview: ImagerLinkPreview?
    let picture: CGImage?
    /// Plus rien n'arrivera : tout est là, ou le site ne donne pas d'aperçu.
    let settled: Bool

    static func awaited(_ address: String) -> ImagerLinkGlimpse {
        ImagerLinkGlimpse(address: address, preview: nil, picture: nil, settled: false)
    }

    var media: MessageCardMedia? {
        picture.map {
            MessageCardMedia(id: MessageCardWebLink.mediaID, kind: .image, aspect: Double($0.width) / Double(max(1, $0.height)))
        }
    }

    /// Ce qui repeint la carte : une autre adresse, des mots ou une image arrivés.
    var key: String { "\(address)|\(preview?.title ?? "")|\(preview?.description ?? "")|\(picture == nil ? 0 : 1)" }
}

@MainActor
protocol ImagerLinkPreviewProviding {
    /// Ce qui est déjà en mémoire — jamais une attente.
    func known(_ address: String) -> ImagerLinkGlimpse
    func resolved(_ address: String) async -> ImagerLinkGlimpse
}

/// L'aperçu vient du magasin que les bulles emploient déjà (`LinkPreviewStore`) :
/// la mémoire à l'ouverture, le réseau après la première peinture.
struct ImagerLinkPreviews: ImagerLinkPreviewProviding {
    private static let maxPixels: CGFloat = 1080

    func known(_ address: String) -> ImagerLinkGlimpse {
        guard let metadata = LinkPreviewStore.shared.metadata(for: address) else { return .awaited(address) }
        let picture = Self.imageAddress(metadata).flatMap { DiskCacheStore.cachedImage(for: $0, maxPixelSize: Self.maxPixels)?.cgImage }
        return Self.glimpse(address, metadata: metadata, picture: picture,
                            settled: picture != nil || Self.imageAddress(metadata) == nil)
    }

    func resolved(_ address: String) async -> ImagerLinkGlimpse {
        guard let metadata = await LinkPreviewStore.shared.resolvedMetadata(for: address) else {
            return ImagerLinkGlimpse(address: address, preview: nil, picture: nil, settled: true)
        }
        guard let image = Self.imageAddress(metadata) else {
            return Self.glimpse(address, metadata: metadata, picture: nil, settled: true)
        }
        let picture = await CacheCoordinator.shared.images.image(for: image, maxPixelSize: Self.maxPixels)?.cgImage
        return Self.glimpse(address, metadata: metadata, picture: picture, settled: true)
    }

    private static func glimpse(_ address: String, metadata: LinkMetadata, picture: CGImage?, settled: Bool) -> ImagerLinkGlimpse {
        ImagerLinkGlimpse(address: address, preview: ImagerLinkPreview(title: metadata.title, description: metadata.description),
                          picture: picture, settled: settled)
    }

    private static func imageAddress(_ metadata: LinkMetadata) -> String? {
        metadata.imageURL.flatMap { $0.isEmpty ? nil : $0 }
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
