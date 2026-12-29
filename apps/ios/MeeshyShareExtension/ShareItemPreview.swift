import Foundation
import MeeshySDK
import UIKit

/// L'aperçu qu'une app hôte sait montrer AVANT de remettre le fichier (#26812) :
/// une vidéo qui descend d'iCloud a son image tout de suite.
///
/// L'app hôte choisit la taille de ce qu'elle rend, et l'extension vit sous un
/// plafond mémoire : une image trop grande pour s'y décoder est laissée, la
/// vignette viendra du fichier copié.
nonisolated enum ShareItemPreview {
    static let side: CGFloat = 160
    /// Quatre mégapixels décodés tiennent en 16 Mo.
    static let maxPixels: CGFloat = 4_000_000

    static func load(from provider: NSItemProvider, deliver: @escaping @Sendable (UIImage?) -> Void) {
        provider.loadPreviewImage(
            options: [NSItemProviderPreferredImageSizeKey: NSValue(cgSize: CGSize(width: side, height: side))],
            completionHandler: handler(deliver))
    }

    private static func handler(_ deliver: @escaping @Sendable (UIImage?) -> Void) -> ShareItemLoader.ItemHandler {
        { item, _ in deliver(reduced(item)) }
    }

    static func reduced(_ item: (any NSSecureCoding)?) -> UIImage? {
        if let image = item as? UIImage { return reduced(image) }
        guard let data = item as? Data else { return nil }
        return ImageDownsampler.thumbnail(data: data, maxPixelSize: side, decodeImmediately: true).map { UIImage(cgImage: $0) }
    }

    private static func reduced(_ image: UIImage) -> UIImage? {
        let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        guard pixels.width > 0, pixels.height > 0, pixels.width * pixels.height <= maxPixels else { return nil }
        let ratio = side / max(pixels.width, pixels.height)
        guard ratio < 1 else { return image }
        return image.preparingThumbnail(of: CGSize(width: pixels.width * ratio, height: pixels.height * ratio))
    }
}
