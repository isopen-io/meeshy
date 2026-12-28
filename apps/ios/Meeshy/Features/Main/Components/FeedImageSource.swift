import CoreGraphics
import MeeshySDK

/// **L'image qu'une carte AFFICHE, et que le préchargement va chercher** (#26656) : une règle, deux appelants. Deux
/// adresses différentes feraient télécharger l'image deux fois.
///
/// La carte prend la variante servie qui couvre sa largeur, jamais l'original de plusieurs mégaoctets : le décodeur
/// ramène de toute façon une image à `DiskCacheStore.fullFormatPixelCap` pixels de côté. Le plein écran,
/// l'enregistrement et le Kernel demandent l'original eux-mêmes.
nonisolated struct FeedImageSource: Equatable {
    /// La plus large carte, à deux pixels par point : une largeur commune aux cartes, au détail et aux réels, pour que
    /// l'image vue dans le fil resserve partout.
    static let targetWidthPx = Int(AttachmentAnimationRule.fullWidthPointSize * 2)

    /// L'image à montrer. `nil` pour un média qui n'en est pas une et n'a pas de vignette.
    let url: String?
    /// L'étage d'attente à télécharger, quand rien ne tient encore lieu de fond.
    let thumbnailURL: String?

    var addresses: [String] { [thumbnailURL, url].compactMap { $0 } }

    /// Une copie déjà sur l'appareil passe d'abord : l'auteur retrouve l'original qu'il vient d'envoyer.
    static func of(_ media: FeedMedia,
                   isOnDevice: (String) -> Bool = BubbleImageSourceLaw.isOnDevice) -> FeedImageSource {
        let thumbnail = media.thumbnailUrl.flatMap { $0.isEmpty ? nil : $0 }
        // Le fichier d'une vidéo n'est pas une image : seule sa vignette l'est.
        guard media.type == .image, let original = media.url, !original.isEmpty else {
            return FeedImageSource(url: thumbnail, thumbnailURL: nil)
        }
        let shown = elected(media, original: original, isOnDevice: isOnDevice)
        let isLight = shown != original || media.width.map { $0 <= targetWidthPx } ?? false
        let hasBackdrop = media.thumbHash?.isEmpty == false
        guard hasBackdrop, isLight || isOnDevice(shown) else {
            return FeedImageSource(url: shown, thumbnailURL: thumbnail == shown ? nil : thumbnail)
        }
        return FeedImageSource(url: shown, thumbnailURL: nil)
    }

    /// Une image qui peut s'animer garde l'original : ses variantes n'en retiennent que la première image.
    private static func elected(_ media: FeedMedia, original: String, isOnDevice: (String) -> Bool) -> String {
        guard let variants = media.imageVariants, !variants.isEmpty,
              !AttachmentAnimationRule.declaresAnimatableContainer(mimeType: media.mimeType ?? "") else { return original }
        return ImageVariantSelector.displayedURL(
            variants: variants, originalURL: original, originalWidth: media.width,
            targetWidthPx: targetWidthPx, isOnDevice: isOnDevice
        ) ?? original
    }
}
