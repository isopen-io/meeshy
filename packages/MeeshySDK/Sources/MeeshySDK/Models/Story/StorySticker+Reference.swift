import Foundation
import CoreGraphics

/// **Un sticker posé PAR SA RÉFÉRENCE (#23147)** : la référence est l'adresse que la couche de la scène rend
/// d'abord.
///
/// Le repli d'un lecteur qui ne lit pas `ref` est l'affaire de la PASSERELLE pour un item de pack ou de
/// bibliothèque : `admitCanvasStickerRefs` (`services/gateway/src/services/posts/canvasStickerRefs.ts`) y projette
/// l'`alt` du MANIFESTE (`legacyEmojiOf`, 16 unités au plus), et seulement quand l'objet n'a aucun repli
/// (`emoji`, `postMediaId`, `templateId`). Un 🖼️ posé ici bloquerait cette projection et montrerait une image
/// générique à tout lecteur web, Android ou ancien iOS ; le client ne pose donc AUCUN emoji pour ces deux
/// genres, et la charge v3 omet la clé (`canvasEmoji`).
extension StorySticker {

    /// L'échelle de RÉFÉRENCE du modèle, celle d'un gabarit : la taille du dessin, sans agrandissement.
    public static let referenceScale: Double = 1.0

    /// Le sticker d'une référence posé en `point`.
    /// - Parameter scale: l'échelle de pose, que décide le site qui connaît l'item (un gabarit ou un item à zones
    ///   garde `referenceScale`, le reste `posedScale`) ; `nil` garde l'échelle de référence.
    public static func posed(reference: StickerReference, sourceLanguage: String?, at point: CGPoint,
                             scale: Double? = nil) -> StorySticker {
        StorySticker(emoji: fallbackEmoji(for: reference), sourceLanguage: sourceLanguage, x: point.x, y: point.y,
                     scale: scale ?? referenceScale, ref: reference)
    }

    /// Le repli écrit à la pose : le glyphe d'un emoji, le repli générique d'un média de fournisseur (qui n'a pas
    /// d'`alt` à projeter), RIEN pour un item de pack ou de bibliothèque dont la passerelle projette l'`alt`. Un
    /// `alt` que la passerelle ne projette pas (vide, ou plus long que `projectedAltMaxLength`) garde le repli
    /// générique : sans lui, un lecteur qui ne lit pas `ref` perdrait le sticker.
    public static func fallbackEmoji(for reference: StickerReference) -> String {
        switch reference {
        case .emoji(let emoji): emoji.glyph.isEmpty ? imageFallbackEmoji : emoji.glyph
        case .provider: imageFallbackEmoji
        case .pack(let pack): projectsAlt(pack.alt) ? "" : imageFallbackEmoji
        case .user(let user): projectsAlt(user.alt) ? "" : imageFallbackEmoji
        }
    }

    /// La borne de `legacyEmojiOf` (`services/gateway/src/services/stickers/messageSticker.ts`), en unités UTF-16.
    public static let projectedAltMaxLength = 16

    /// La passerelle projette-t-elle cet `alt` en repli ? La loi de `legacyEmojiOf` : rogné, non vide, au plus
    /// `projectedAltMaxLength` unités UTF-16.
    public static func projectsAlt(_ alt: String) -> Bool {
        let trimmed = alt.trimmingCharacters(in: .whitespacesAndNewlines)
        return !trimmed.isEmpty && trimmed.utf16.count <= projectedAltMaxLength
    }

    /// La passerelle projette-t-elle le repli de cette référence ? Oui pour un pack ou un sticker de bibliothèque.
    static func gatewayProjectsFallback(of reference: StickerReference?) -> Bool {
        switch reference {
        case .pack?, .user?: true
        case .emoji?, .provider?, nil: false
        }
    }

    /// L'emoji que la charge v3 porte, ou `nil` pour OMETTRE la clé : un sticker de pack ou de bibliothèque sans
    /// repli, ni image, ni gabarit laisse la passerelle y projeter l'`alt` du manifeste.
    public var canvasEmoji: String? {
        let leavesItToTheGateway = emoji.isEmpty && postMediaId.isEmpty && templateId.isEmpty
            && Self.gatewayProjectsFallback(of: ref)
        return leavesItToTheGateway ? nil : wireEmoji
    }
}
