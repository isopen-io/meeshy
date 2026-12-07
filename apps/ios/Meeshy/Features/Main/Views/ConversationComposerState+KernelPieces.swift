import Foundation
import MeeshySDK
import MeeshyUI

// MARK: - Les pièces de la zone d'attachement et leur brouillon durable
//
// Une pièce sortie du Kernel (#22449) n'a qu'UNE copie, dans tmp : protégée
// tant que l'appareil est verrouillé, jamais sauvegardée. Le brouillon durable
// (Documents, sauvegardé par iCloud) ne la recopie pas, et quitter la
// conversation l'efface tant qu'elle n'est pas partie.

extension ConversationComposerState {

    /// Ajoute une pièce « fichier » dont la copie existe DÉJÀ dans notre
    /// conteneur, et rend son identifiant. Seule voie vers la zone pour un
    /// fichier importé, déposé ou collé.
    @discardableResult
    mutating func appendFilePiece(_ copy: ImportedFileCopy, origin: ContentOrigin = .imported) -> String {
        let attachmentId = UUID().uuidString
        let attachment = MessageAttachment(
            id: attachmentId,
            fileName: copy.fileName,
            originalName: copy.fileName,
            mimeType: copy.mimeType,
            fileSize: copy.fileSize,
            fileUrl: copy.tempURL.absoluteString,
            thumbnailColor: MeeshyColors.infoHex, origin: origin,
            audioKind: AudioKind.declared(forPickedMimeType: copy.mimeType)
        )
        pendingMediaFiles[attachmentId] = copy.tempURL
        pendingAttachments.append(attachment)
        if copy.isKernelExit { kernelPieceIds.insert(attachmentId) }
        return attachmentId
    }

    /// Ce que le brouillon durable a le droit de recopier : tout, sauf les
    /// pièces sorties du Kernel.
    var durableDraftMedia: (attachments: [MessageAttachment], files: [String: URL], assetLinks: [String: String]) {
        (pendingAttachments.filter { !kernelPieceIds.contains($0.id) },
         pendingMediaFiles.filter { !kernelPieceIds.contains($0.key) },
         libraryAssetLinks.filter { !kernelPieceIds.contains($0.key) })
    }

    /// Quitter la conversation : les pièces du Kernel encore dans la zone
    /// partent avec leur copie. Une pièce déjà envoyée a quitté la zone, et son
    /// fichier reste à l'envoi qui le téléverse.
    mutating func discardKernelPieces() {
        let onTray = Set(pendingAttachments.map(\.id)).intersection(kernelPieceIds)
        kernelPieceIds = []
        guard !onTray.isEmpty else { return }
        pendingAttachments.removeAll { onTray.contains($0.id) }
        for id in onTray {
            if let url = pendingMediaFiles.removeValue(forKey: id) { try? FileManager.default.removeItem(at: url) }
            pendingThumbnails.removeValue(forKey: id)
        }
    }
}

extension MessageDraftMediaStore {
    /// Le brouillon durable d'une zone d'attachement : les pièces du Kernel n'y entrent jamais.
    @discardableResult
    static func persist(draftOf state: ConversationComposerState, userId: String, conversationId: String) -> [DraftAttachmentRef] {
        let media = state.durableDraftMedia
        return persist(attachments: media.attachments, files: media.files, assetLinks: media.assetLinks,
                       userId: userId, conversationId: conversationId)
    }
}
