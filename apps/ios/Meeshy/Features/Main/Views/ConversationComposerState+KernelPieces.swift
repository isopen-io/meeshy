import Foundation
import MeeshySDK
import MeeshyUI
import UIKit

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
        if let thumbnail = copy.thumbnail.flatMap(UIImage.init(data:)) { pendingThumbnails[attachmentId] = thumbnail }
        if let key = copy.sourceKey {
            sourcePieceLinks = RecentMediaAttachmentLink.linking(key, to: attachmentId, in: sourcePieceLinks,
                                                                 liveAttachmentIds: liveAttachmentIds)
        }
        return attachmentId
    }

    /// Les médias Meeshy de la zone, dans son ordre (#22448).
    /// Dérivées de la zone comme les assets de la photothèque : retirer, échouer ou envoyer libère la tuile.
    var attachedSourcePieceKeys: [String] {
        RecentMediaAttachmentLink.attachedAssetIds(links: sourcePieceLinks, liveAttachmentIds: liveAttachmentIds)
    }

    /// Une pièce tirée d'une publication, la mienne ou celle que j'ai republiée.
    func isFromPublication(_ attachmentId: String) -> Bool {
        sourcePieceLinks[attachmentId]?.hasPrefix(SourcePieceKey.scene("").rawValue) ?? false
    }

    /// Ce que l'appui long de cette pièce garderait dans le Kernel (#23117) ; `nil` : il ne l'offre pas.
    func kernelFile(of attachment: MessageAttachment, viewerIsRegistered: Bool, kernelAvailable: Bool) -> KernelLocalFile? {
        KernelPendingKeep.file(type: attachment.type, at: pendingMediaFiles[attachment.id], originalName: attachment.originalName,
                               mimeType: attachment.mimeType, viewerIsRegistered: viewerIsRegistered,
                               kernelAvailable: kernelAvailable, isFromPublication: isFromPublication(attachment.id))
    }

    /// Les pièces de la zone venues du média Meeshy `key`.
    func sourcePieceAttachmentIds(for key: String) -> [String] {
        let live = Set(liveAttachmentIds)
        return sourcePieceLinks.filter { $0.value == key && live.contains($0.key) }.map(\.key).sorted()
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

/// Ce que l'interface dit d'une pièce du Kernel.
enum KernelPieceCopy {
    /// Une pièce du Kernel ne part qu'en ligne : aucune copie n'attend le réseau sur l'appareil.
    static var onlineOnly: String {
        String(localized: "kernel.piece.onlineOnly",
               defaultValue: "Une pièce de ton Kernel ne part qu'avec du réseau : elle n'attend jamais sur l'appareil. Réessaie une fois connecté.")
    }

    /// Ce qui a arrêté une pièce du Kernel (#26581) : le réseau, ou un serveur muet ou en panne. `nil` : un refus, ou une
    /// autre cause que la bulle ne détaille pas. La même loi que sur Android (`MediaServerUnavailable`).
    static func unsentReason(_ error: any Error, isOnline: Bool) -> String? {
        guard isOnline, (error as? URLError)?.code != .notConnectedToInternet else { return onlineOnly }
        return isServerSilent(error) ? KernelErrorWords.message(for: KernelServiceError.serverSilent(retryAfter: nil)) : nil
    }

    private static func isServerSilent(_ error: any Error) -> Bool {
        switch error {
        case let error as URLError:
            guard error.code != .cancelled, error.code != .badURL else { return false }
            return error.uploadStatus.map { $0 >= 500 || $0 == 408 } ?? true
        case MeeshyError.network, is TusResumeRetriableError: return true
        case MeeshyError.server(let status, _): return status >= 500
        default: return false
        }
    }

    /// Ni le fil ni la file durable ne la tiennent plus : il faut la choisir de nouveau (#26581).
    static var lost: String {
        String(localized: "kernel.piece.lost",
               defaultValue: "Non envoyé : média absent de cet appareil. Touchez pour le retirer, puis rechoisissez-le.")
    }

    /// Au toucher d'Envoyer, hors ligne, une zone qui porte une pièce du Kernel
    /// ne bouge pas : la pièce reste, et le motif est dit.
    @MainActor
    static func refusesOffline(_ state: ConversationComposerState,
                               isOnline: Bool = NetworkMonitor.shared.isOnline) -> Bool {
        guard state.carriesKernelPiece, !isOnline else { return false }
        FeedbackToastManager.shared.showError(onlineOnly)
        return true
    }
}

extension ConversationComposerState {
    /// La zone porte une pièce du Kernel.
    var carriesKernelPiece: Bool { pendingAttachments.contains { kernelPieceIds.contains($0.id) } }

    /// Une pièce du Kernel retouchée garde la protection de sa copie : son
    /// dérivé est illisible tant que l'appareil est verrouillé.
    func retouchWritingOptions(for attachmentId: String) -> Data.WritingOptions {
        kernelPieceIds.contains(attachmentId) ? [.atomic, .completeFileProtection] : .atomic
    }

    /// Où s'écrit la retouche d'une pièce : celle du Kernel reste dans le dossier de ses copies.
    func retouchFolder(for attachmentId: String) -> URL {
        guard kernelPieceIds.contains(attachmentId) else { return FileManager.default.temporaryDirectory }
        return (try? KernelExitFile.home()) ?? KernelExitFile.folder
    }

    /// Le dérivé d'une pièce du Kernel écrit par un autre (la vidéo rendue par la scène, le son recoupé) reçoit la même
    /// protection que sa copie, et la rejoint.
    func adoptRetouchedFile(_ url: URL, of attachmentId: String) -> URL {
        guard kernelPieceIds.contains(attachmentId) else { return url }
        let files = FileManager.default
        try? files.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
        let adopted = retouchFolder(for: attachmentId).appendingPathComponent(url.lastPathComponent)
        return (try? files.moveItem(at: url, to: adopted)) != nil ? adopted : url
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
