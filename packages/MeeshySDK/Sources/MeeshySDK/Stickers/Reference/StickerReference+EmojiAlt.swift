import Foundation

/// **Ce qu'une référence peut DIRE hors de sa vue (#23147)** : la règle de la passerelle pour la bannière d'un
/// sticker (`stickerDetailOf`, `services/gateway/src/services/notifications/content-detail.ts`, #14309), reprise
/// telle quelle par l'aperçu de liste, la carte d'un message et le repli d'une scène.
///
/// Un `alt` ne sort de la vue du sticker que s'il n'est QUE des emoji : celui d'un emoji, celui d'un item de pack
/// quand il en est un. Le texte alternatif d'un sticker de bibliothèque, celui d'un pack qui écrirait des mots et
/// le titre d'un média de fournisseur sont écrits par quelqu'un : ils restent dans la vue du sticker, qui les dit
/// à VoiceOver, et ne partent ni dans une ligne de liste ni dans une carte.
extension StickerReference {

    /// L'emoji que la référence peut montrer hors de sa vue, ou `nil`.
    public var emojiAlt: String? {
        switch self {
        case .emoji(let emoji):
            return emoji.glyph.isEmpty ? nil : emoji.glyph
        case .pack(let pack):
            return Self.onlyEmoji(pack.alt)
        case .user, .provider:
            return nil
        }
    }

    /// Le texte s'il n'est qu'une suite d'emoji (la clé d'un emoji le lit), sans ses blancs de bord.
    static func onlyEmoji(_ text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return EmojiStickerRef.key(forGlyph: trimmed) == nil ? nil : trimmed
    }
}
