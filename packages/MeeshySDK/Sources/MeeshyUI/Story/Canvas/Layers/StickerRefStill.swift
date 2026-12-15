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
///   `StickerRefView` (`StickerZoneTextOverlay`), rendue par `ImageRenderer` (iOS 16) dans le carré de référence,
///   dans la police de chaque zone, lue AVANT le rendu (`StickerZoneFaces`, #23530) : un rendu hors écran
///   n'attend rien.
///
/// Le résultat se garde dans un cache BORNÉ en octets, indexé par une clé STABLE (genre, identité, version,
/// variante, textes triés par zone, prisme) : une couche reconfigurée à chaque image d'un geste retrouve son image
/// sans rien relire ni clignoter. **Un sticker de BIBLIOTHÈQUE n'y entre jamais** : il passe toujours par
/// `UserStickerStore`, qui sait de quel serveur et de quel compte il vient, l'oublie au bout de cinq minutes et à
/// chaque changement de session. Le cache s'oublie avec lui (`purge`, à la fermeture de session).
public enum StickerRefStill {

    /// Le côté, en pixels, de l'image fabriquée : celui du carré de référence d'un sticker (512).
    static let pixelSide = StickerPackRevisionLimits.canvas

    private nonisolated static let stills: LockedCache<NSString, CGImage> = LockedCache({
        let cache = NSCache<NSString, CGImage>()
        cache.totalCostLimit = 32 * 1024 * 1024
        return cache
    }())

    /// La clé d'une référence pour un lecteur, stable d'un lancement à l'autre : jamais la description d'un
    /// dictionnaire, dont l'ordre n'est pas garanti.
    nonisolated static func key(_ ref: StickerReference, prism: [String]) -> String {
        var parts = [kind(of: ref), ref.identity]
        if case .pack(let pack) = ref {
            parts += ["\(pack.rev)", pack.lang ?? ""]
            parts += pack.slots.keys.sorted().map { "\($0)=\(pack.slots[$0] ?? "")" }
        }
        return (parts + ["|"] + prism).joined(separator: "\u{1F}")
    }

    /// La clé sous laquelle l'image se GARDE ; `nil` pour un sticker de bibliothèque, et pour un média de
    /// fournisseur (#23146) : ni l'un ni l'autre ne se garde ici. Les rendus EN UN COUP (couverture du brouillon,
    /// écrite sur disque ; export vers Photos) ne lisent que cette mémoire : une image de KLIPY n'y entre donc
    /// jamais, et ils peignent le repli — KLIPY interdit de stocker ou de copier ses médias.
    nonisolated static func memoKey(_ ref: StickerReference, prism: [String]) -> String? {
        switch ref {
        case .user, .provider: return nil
        case .pack, .emoji: return key(ref, prism: prism)
        }
    }

    private nonisolated static func kind(of ref: StickerReference) -> String {
        switch ref {
        case .pack: "pack"
        case .user: "user"
        case .emoji: "emoji"
        case .provider: "provider"
        }
    }

    /// L'image déjà fabriquée pour cette clé, sans rien lire.
    nonisolated static func remembered(_ key: String?) -> CGImage? {
        key.flatMap { stills.object(forKey: $0 as NSString) }
    }

    nonisolated static func remember(_ image: CGImage, for key: String?) {
        guard let key else { return }
        stills.setObject(image, forKey: key as NSString, cost: image.bytesPerRow * image.height)
    }

    /// Oublie toutes les images fabriquées : à la déconnexion et à la bascule de compte, avec `UserStickerStore`.
    public nonisolated static func purge() {
        stills.removeAllObjects()
    }

    /// L'image fixe d'une référence, hors de toute scène (la zone d'envoi d'un commentaire, #23744) : la même que
    /// celle d'une couche, gardée sous la même clé. `nil` pour un repli.
    public static func image(for ref: StickerReference, prism: [String],
                             loader: any StickerRefLoading = StickerRefLoader.shared) async -> CGImage? {
        let memoKey = memoKey(ref, prism: prism)
        if let kept = remembered(memoKey) { return kept }
        guard let still = await still(of: await loader.artwork(for: ref, prism: prism)) else { return nil }
        remember(still, for: memoKey)
        return still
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
            guard !pack.texts.isEmpty || !pack.gauges.isEmpty else { return base.cgImage }
            await StickerZoneFaces.shared.load(pack.texts)
            return withZoneTexts(base, texts: pack.texts, gauges: pack.gauges)
        case .providerMedia(_, let data):
            return await firstFrame(data, maxPixelSize: pixelSide)?.cgImage
        case .provider, .providerMissing, .unavailable:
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

    /// Le cycle animé d'octets d'image (un GIF de fournisseur, #23146), décodé HORS du fil principal : un média
    /// de 15 Mo décodé sur le fil principal ferait perdre des images à la pose. `nil` pour une image fixe.
    @concurrent
    nonisolated static func animatedCycle(_ data: Data, maxPixelSize: Int) async -> sending AnimatedImageDecoder.Decoded? {
        AnimatedImageDecoder.decode(data, maxPixelSize: maxPixelSize)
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

    /// L'actif, ses jauges et les textes de ses zones, posés par les vues PARTAGÉES (`StickerGaugeOverlay`,
    /// `StickerZoneTextOverlay`), dans le carré de référence : ni seconde mise en page, ni seconde typographie.
    static func withZoneTexts(_ base: UIImage, texts: [StickerZoneText], gauges: [StickerGaugePose] = []) -> CGImage? {
        let side = CGFloat(pixelSide)
        let renderer = ImageRenderer(content: ZStack {
            Image(uiImage: base).resizable().scaledToFit()
            StickerGaugeOverlay(gauges: gauges)
            StickerZoneTextOverlay(texts: texts)
        }
        .frame(width: side, height: side))
        renderer.scale = 1
        return renderer.cgImage
    }
}
