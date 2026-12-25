import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le sticker d'un commentaire, tel qu'on le lit** (#23513).
///
/// Il se dessine par l'ATOME des bulles (`MessageStickerArtwork`) et se touche
/// comme une bulle (`stickerSheetOnTap` : la fiche, son favori) — aucune
/// jumelle. Un descripteur hérité voyage avec son image, première image du
/// commentaire : elle devient le dessin du sticker et ne se rend plus comme une
/// photo à côté de lui.
struct CommentStickerFace: Equatable {
    let sticker: BubbleContent.Sticker
    /// La pièce du commentaire que le sticker dessine, à retirer des médias.
    let pictureMediaId: String?

    static func of(
        _ comment: FeedComment,
        readerPrism: [String] = ReaderPrism.resolve(for: AuthManager.shared.currentUser)
    ) -> CommentStickerFace? {
        let attachments = comment.media.filter { $0.type == .image }.prefix(1).map { $0.toMessageAttachment() }
        guard let sticker = BubbleContent.resolveSticker(comment.sticker, attachments: Array(attachments),
                                                         readerPrism: readerPrism) else {
            return nil
        }
        return CommentStickerFace(sticker: sticker, pictureMediaId: sticker.picture?.attachmentId)
    }

    /// Les médias qui restent à rendre sous le sticker.
    func remainingMedia(of comment: FeedComment) -> [FeedMedia] {
        guard let pictureMediaId else { return comment.media }
        return comment.media.filter { $0.id != pictureMediaId }
    }
}

/// Le dessin du sticker d'un commentaire : plus petit qu'en bulle, fond
/// transparent, même toucher.
struct CommentStickerArtwork: View, Equatable {
    let face: CommentStickerFace
    let isMine: Bool
    let authorName: String
    var side: CGFloat = Self.side

    /// Le côté d'un sticker de commentaire : il accompagne une ligne de texte,
    /// il ne remplit pas une conversation.
    static let side: CGFloat = 112
    /// Dans l'aperçu des commentaires d'une carte du fil.
    static let previewSide: CGFloat = 64

    var body: some View {
        MessageStickerArtwork(sticker: face.sticker, side: side)
            .modifier(StickerCutout())
            .stickerSheetOnTap(sticker: face.sticker, isMine: isMine, senderName: authorName)
            .accessibilityLabel(BubbleSticker.accessibilityLabel(for: face.sticker))
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// **Le corps visuel d'un commentaire sous son texte** : le sticker s'il en
/// porte un, puis les médias qui restent — l'image que le sticker dessine n'y
/// figure plus. Les trois surfaces de commentaire le montent à la place de leur
/// boucle de médias, sans rien savoir du sticker.
struct CommentStickerSlot<Media: View>: View {
    let comment: FeedComment
    var side: CGFloat = CommentStickerArtwork.side
    /// La surface ne rend que le premier média (aperçu du fil, story).
    var firstMediaOnly = false
    @ViewBuilder let media: (FeedMedia) -> Media

    var body: some View {
        let face = CommentStickerFace.of(comment)
        let remaining = face?.remainingMedia(of: comment) ?? comment.media
        if let face {
            CommentStickerArtwork(face: face, isMine: comment.authorId == AuthManager.shared.currentUser?.id,
                                  authorName: comment.author, side: side)
        }
        ForEach(firstMediaOnly ? Array(remaining.prefix(1)) : remaining) { media($0) }
    }

    /// Un commentaire-sticker sans texte ne pose pas de ligne vide.
    static func showsText(_ text: String, of comment: FeedComment) -> Bool {
        !text.isEmpty || comment.sticker == nil || CommentStickerFace.of(comment) == nil
    }
}
