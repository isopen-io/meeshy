import SwiftUI
import MeeshySDK
import MeeshyUI

/// **L'image qu'un écran AFFICHE, et que le préchargement va chercher** (#26656) : une règle, tous les appelants. Deux
/// adresses différentes feraient télécharger l'image deux fois.
///
/// L'écran prend la variante servie qui couvre sa largeur, jamais l'original de plusieurs mégaoctets : le décodeur
/// ramène de toute façon une image à `DiskCacheStore.fullFormatPixelCap` pixels de côté. Le plein écran,
/// l'enregistrement et le Kernel demandent l'original eux-mêmes.
nonisolated struct FeedImageSource: Equatable {
    /// La plus large carte, à deux pixels par point : une largeur commune aux cartes, au détail et aux réels, pour que
    /// l'image vue dans le fil resserve partout.
    static let targetWidthPx = widthPx(points: AttachmentAnimationRule.fullWidthPointSize)

    /// La largeur à couvrir d'une case de `points`, à la densité commune.
    static func widthPx(points: CGFloat) -> Int { Int((points * 2).rounded()) }

    /// L'image à montrer. `nil` pour un média qui n'en est pas une et n'a pas de vignette.
    let url: String?
    /// L'étage d'attente à télécharger, quand rien ne tient encore lieu de fond.
    let thumbnailURL: String?
    /// La vignette que le ThumbHash dispense de demander. Elle ne part que si `url` n'arrive pas, au lieu d'un flou sans
    /// fin : jamais d'avance, donc jamais dans `addresses`.
    var reserveThumbnailURL: String? = nil

    var addresses: [String] { [thumbnailURL, url].compactMap { $0 } }

    /// Une copie déjà sur l'appareil passe d'abord : l'auteur retrouve l'original qu'il vient d'envoyer.
    static func of(_ media: FeedMedia, targetWidthPx: Int = FeedImageSource.targetWidthPx,
                   isOnDevice: (String) -> Bool = BubbleImageSourceLaw.isOnDevice) -> FeedImageSource {
        elect(ServedImage(media), targetWidthPx: targetWidthPx, isOnDevice: isOnDevice)
    }

    /// La même règle pour une pièce de message.
    static func of(_ attachment: MessageAttachment, targetWidthPx: Int,
                   isOnDevice: (String) -> Bool = BubbleImageSourceLaw.isOnDevice) -> FeedImageSource {
        elect(ServedImage(attachment), targetWidthPx: targetWidthPx, isOnDevice: isOnDevice)
    }

    /// L'étage d'attente d'une forme que son hôte a élue lui-même.
    static func showing(_ url: String, of attachment: MessageAttachment, targetWidthPx: Int,
                        isOnDevice: (String) -> Bool = BubbleImageSourceLaw.isOnDevice) -> FeedImageSource {
        waiting(for: url, of: ServedImage(attachment), targetWidthPx: targetWidthPx, isOnDevice: isOnDevice)
    }

    /// Une case plus étroite que la miniature servie la montre SEULE, comme la pellicule de la galerie : ni variante, ni
    /// original.
    static func miniature(of attachment: MessageAttachment) -> String? {
        let image = ServedImage(attachment)
        return image.thumbnail ?? (image.isImage ? image.original : nil)
    }

    /// Tant que la forme élue n'est pas là, la plus nette déjà sur l'appareil couvre l'attente, sans aucune requête :
    /// ouvrir une case du fil repart de l'image que cette case montrait.
    func coveredFromDevice(_ attachment: MessageAttachment,
                           isOnDevice: (String) -> Bool = BubbleImageSourceLaw.isOnDevice) -> FeedImageSource {
        guard let url, !isOnDevice(url) else { return self }
        let local = GalleryImageSource.sharpestOnDevice(for: attachment, isOnDevice: isOnDevice)
            ?? ServedImage(attachment).thumbnail.flatMap { isOnDevice($0) ? $0 : nil }
        return local.map { FeedImageSource(url: url, thumbnailURL: $0) } ?? self
    }

    private static func elect(_ image: ServedImage, targetWidthPx: Int, isOnDevice: (String) -> Bool) -> FeedImageSource {
        // Le fichier d'une vidéo n'est pas une image : seule sa vignette l'est.
        guard image.isImage, let original = image.original else {
            return FeedImageSource(url: image.thumbnail, thumbnailURL: nil)
        }
        let shown = shownForm(of: image, original: original, targetWidthPx: targetWidthPx, isOnDevice: isOnDevice)
        return waiting(for: shown, of: image, targetWidthPx: targetWidthPx, isOnDevice: isOnDevice)
    }

    /// Une image qui peut s'animer garde l'original : ses variantes n'en retiennent que la première image.
    private static func shownForm(of image: ServedImage, original: String, targetWidthPx: Int,
                                  isOnDevice: (String) -> Bool) -> String {
        guard !image.variants.isEmpty,
              !AttachmentAnimationRule.declaresAnimatableContainer(mimeType: image.mimeType) else { return original }
        return ImageVariantSelector.displayedURL(
            variants: image.variants, originalURL: original, originalWidth: image.width,
            targetWidthPx: targetWidthPx, isOnDevice: isOnDevice
        ) ?? original
    }

    /// Un original lourd garde sa vignette, même sous un ThumbHash : le flou durerait le temps de plusieurs mégaoctets.
    private static func waiting(for shown: String, of image: ServedImage, targetWidthPx: Int,
                                isOnDevice: (String) -> Bool) -> FeedImageSource {
        let isLight = shown != image.original || image.width.map { $0 <= targetWidthPx } ?? false
        let thumbnail = image.thumbnail == shown ? nil : image.thumbnail
        guard image.hasThumbHash, isLight || isOnDevice(shown) else {
            return FeedImageSource(url: shown, thumbnailURL: thumbnail)
        }
        return FeedImageSource(url: shown, thumbnailURL: nil, reserveThumbnailURL: thumbnail)
    }
}

/// Ce qu'un média de publication et une pièce de message servent de la même façon.
private nonisolated struct ServedImage {
    let isImage: Bool
    let original: String?
    let thumbnail: String?
    let hasThumbHash: Bool
    let width: Int?
    let variants: [MeeshyImageVariant]
    let mimeType: String

    init(_ media: FeedMedia) {
        isImage = media.type == .image
        original = Self.address(media.url)
        thumbnail = Self.address(media.thumbnailUrl)
        hasThumbHash = media.thumbHash?.isEmpty == false
        width = media.width
        variants = media.imageVariants ?? []
        mimeType = media.mimeType ?? ""
    }

    init(_ attachment: MessageAttachment) {
        isImage = attachment.type == .image
        original = Self.address(attachment.fileUrl)
        thumbnail = Self.address(attachment.thumbnailUrl)
        hasThumbHash = attachment.thumbHash?.isEmpty == false
        width = attachment.width
        variants = attachment.imageVariants ?? []
        mimeType = attachment.mimeType
    }

    private static func address(_ url: String?) -> String? { url.flatMap { $0.isEmpty ? nil : $0 } }
}

extension ProgressiveCachedImage {
    /// L'image élue par `FeedImageSource`, avec l'étage d'attente qu'elle a élu : quand il y en a un, il se demande.
    /// Sinon la vignette de réserve attend l'échec du plein format.
    init(
        thumbHash: String?,
        source: FeedImageSource,
        autoLoad: Bool = false,
        targetSize: CGSize? = nil,
        onFullImageLoaded: (@MainActor () -> Void)? = nil,
        reloadToken: AnyHashable? = nil,
        byteSize: Int? = nil,
        @ViewBuilder placeholder: @escaping () -> Placeholder
    ) {
        self.init(
            thumbHash: thumbHash, thumbnailUrl: source.thumbnailURL ?? source.reserveThumbnailURL, fullUrl: source.url,
            autoLoad: autoLoad, targetSize: targetSize, onFullImageLoaded: onFullImageLoaded, reloadToken: reloadToken,
            byteSize: byteSize, thumbnailStage: source.thumbnailURL == nil ? .whenUncovered : .elected,
            placeholder: placeholder
        )
    }
}
