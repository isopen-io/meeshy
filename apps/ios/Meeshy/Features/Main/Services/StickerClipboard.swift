import UIKit
import MeeshySDK

/// **Un sticker Meeshy se copie en IMAGE** (#23150) : « Copier » d'un message
/// sticker met au presse-papiers ce que la bulle dessine, pour qu'il se colle
/// dans Meeshy comme dans une autre app.
///
/// La source suit ce que le sticker porte : son image jointe d'abord (pack,
/// bibliothèque, gabarit rendu), sinon le glyphe que sa référence désigne
/// (#23147, aucun octet n'a voyagé). La loi de sortie du message reste le
/// verrou : `MessageExitTransport.copySticker` la lit avant d'écrire.
nonisolated enum StickerClipboard {
    enum Source: Equatable {
        case picture(urlString: String)
        case emoji(String)
    }

    static func source(of message: MeeshyMessage) -> Source? {
        guard let sticker = message.sticker else { return nil }
        if let picture = message.attachments.first(where: { $0.type == .image }), !picture.fileUrl.isEmpty {
            return .picture(urlString: picture.fileUrl)
        }
        guard let glyph = sticker.displayedEmoji, !glyph.isEmpty else { return nil }
        return .emoji(glyph)
    }

    /// Le message se copie-t-il comme un sticker plutôt que comme un texte ?
    static func copiesAsSticker(_ message: MeeshyMessage) -> Bool {
        message.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && source(of: message) != nil
    }
}
