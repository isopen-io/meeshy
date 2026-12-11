import SwiftUI
import UIKit
import MeeshySDK

/// **L'image FIXE d'un sticker par référence, pour une couche de scène (#23147).**
///
/// `StoryStickerLayer` est un `CALayer` : il ne monte pas `StickerRefView`. Il pose une image, et cette image se
/// fabrique ici, une fois par référence et par prisme :
/// - un `.lottie` donne sa PREMIÈRE image (`MeeStickerCatalog.still`), jamais son film entier ;
/// - un WebP ou une image de bibliothèque donne sa première image, réduite hors du fil principal ;
/// - un emoji donne son glyphe ;
/// - les textes des ZONES d'un item se posent par-dessus, avec la mise en page PARTAGÉE : la même vue que
///   `StickerRefView` (`StickerZoneTextOverlay`), rendue par `ImageRenderer` (iOS 16) dans le carré de référence.
///
/// Le résultat se garde dans un cache BORNÉ en octets, indexé par la référence et le prisme : une couche
/// reconfigurée à chaque image d'un geste retrouve son image sans rien relire ni clignoter.
enum StickerRefStill {

    /// Le côté, en pixels, de l'image fabriquée : celui du carré de référence d'un sticker (512).
    static let pixelSide = StickerPackRevisionLimits.canvas

    private nonisolated static let stills: LockedCache<NSString, CGImage> = LockedCache({
        let cache = NSCache<NSString, CGImage>()
        cache.totalCostLimit = 32 * 1024 * 1024
        return cache
    }())

    /// La clé d'une référence pour un lecteur : l'item, sa version, ses textes et le prisme qui élit la variante.
    nonisolated static func key(_ ref: StickerReference, prism: [String]) -> String {
        "\(String(describing: ref))|\(prism.joined(separator: ","))"
    }

    /// L'image déjà fabriquée pour cette clé, sans rien lire.
    nonisolated static func remembered(_ key: String) -> CGImage? {
        stills.object(forKey: key as NSString)
    }

    nonisolated static func remember(_ image: CGImage, for key: String) {
        stills.setObject(image, forKey: key as NSString, cost: image.bytesPerRow * image.height)
    }

    /// L'image fixe de ce que la référence dessine ; `nil` pour un repli ou un média de fournisseur.
    static func still(of artwork: StickerRefArtwork) async -> CGImage? {
        switch artwork {
        case .glyph(let glyph):
            return StoryStickerRasterizer.shared.cgImage(for: glyph, size: CGFloat(pixelSide))
        case .image(let data):
            return await firstFrame(data, maxPixelSize: pixelSide)?.cgImage
        case .pack(let pack):
            guard let base = await baseImage(of: pack) else { return nil }
            return pack.texts.isEmpty ? base.cgImage : withZoneTexts(base, texts: pack.texts)
        case .provider, .unavailable:
            return nil
        }
    }

    /// L'actif d'un item de pack, réduit à sa première image.
    private static func baseImage(of pack: StickerPackArtwork) async -> UIImage? {
        switch pack.format {
        case .webp:
            return await firstFrame(pack.data, maxPixelSize: pixelSide)
        case .lottie:
            guard let url = await StickerFilmFile.url(for: pack.data, sha256: pack.sha256) else { return nil }
            return await MeeStickerCatalog.still(at: url, maxPixelSize: pixelSide)
        }
    }

    /// La première image d'octets d'image, réduite à `maxPixelSize` de côté, hors du fil principal.
    @concurrent
    nonisolated static func firstFrame(_ data: Data, maxPixelSize: Int) async -> UIImage? {
        guard let image = UIImage(data: data) else { return nil }
        let width = image.size.width * image.scale
        let height = image.size.height * image.scale
        let longest = max(width, height)
        guard longest > CGFloat(maxPixelSize), longest > 0 else { return image }
        let ratio = CGFloat(maxPixelSize) / longest
        return image.preparingThumbnail(of: CGSize(width: width * ratio, height: height * ratio)) ?? image
    }

    /// L'actif et les textes de ses zones, posés par la vue PARTAGÉE (`StickerZoneTextOverlay`), dans le carré
    /// de référence : ni seconde mise en page, ni seconde typographie.
    static func withZoneTexts(_ base: UIImage, texts: [StickerZoneText]) -> CGImage? {
        let side = CGFloat(pixelSide)
        let renderer = ImageRenderer(content: ZStack {
            Image(uiImage: base).resizable().scaledToFit()
            StickerZoneTextOverlay(texts: texts)
        }
        .frame(width: side, height: side))
        renderer.scale = 1
        return renderer.cgImage
    }
}
