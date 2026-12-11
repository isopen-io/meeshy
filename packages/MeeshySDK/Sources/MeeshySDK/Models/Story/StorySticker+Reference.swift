import Foundation
import CoreGraphics

/// **Un sticker posé PAR SA RÉFÉRENCE (#23147)** : la référence est l'adresse que la couche de la scène rend
/// d'abord ; l'emoji n'est que le repli d'un lecteur qui ne sait pas la lire.
extension StorySticker {

    /// Le sticker d'une référence posé en `point` : son repli, et l'échelle à laquelle il se voit d'emblée.
    /// - Parameter scale: l'échelle de pose ; `nil` applique `referenceScale(for:)`.
    public static func posed(reference: StickerReference, sourceLanguage: String?, at point: CGPoint,
                             scale: Double? = nil) -> StorySticker {
        var sticker = StorySticker(emoji: fallbackEmoji(for: reference), sourceLanguage: sourceLanguage,
                                   x: point.x, y: point.y, ref: reference)
        if let chosen = scale ?? referenceScale(for: reference) { sticker.scale = chosen }
        return sticker
    }

    /// Le glyphe d'un emoji ; le repli d'une image pour tout le reste.
    public static func fallbackEmoji(for reference: StickerReference) -> String {
        guard case .emoji(let emoji) = reference, !emoji.glyph.isEmpty else { return imageFallbackEmoji }
        return emoji.glyph
    }

    /// `posedScale` — le sticker se voit en grand —, sauf un item de pack dont l'auteur a écrit les zones : comme
    /// un gabarit, il garde l'échelle de référence (`nil`), ses textes déjà mesurés dans leurs zones.
    public static func referenceScale(for reference: StickerReference) -> Double? {
        if case .pack(let pack) = reference, !pack.slots.isEmpty { return nil }
        return posedScale
    }
}
