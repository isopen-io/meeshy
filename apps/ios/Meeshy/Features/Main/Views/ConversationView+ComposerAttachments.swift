// MARK: - Extracted from ConversationView+Composer.swift (#4105)
//
// Aperçu des pièces jointes en attente d'envoi dans le composer : la zone,
// ses tuiles et leurs actions (suppression, tap, lecture d'un vocal).
import SwiftUI
import Combine
import PhotosUI
import AVFoundation
import MeeshySDK
import MeeshyUI

extension ConversationView {

    // MARK: - Pending Attachments Preview
    //
    // La zone et sa tuile sont celles de TOUT le produit
    // (`ComposerAttachmentZone`, `ComposerAttachmentTile`, #9736) : cette
    // surface n'y verse que ses pièces.
    var pendingAttachmentsPreview: some View {
        ComposerAttachmentZone(accentColor: accentColor) {
            ForEach(composerState.preparingAttachments) { prep in
                AttachmentLoadingTile(prep: prep) {
                    cancelPreparation(prep)
                }
            }
            ForEach(composerState.pendingAttachments) { attachment in
                attachmentPreviewTile(attachment)
            }
            ForEach(composerState.pendingStickers) { pending in
                PendingStickerTile(pending: pending, tint: accentColor) {
                    meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                        composerState.pendingStickers.removeAll { $0.id == pending.id }
                    }
                }
            }
            if let place = composerState.pendingPlace {
                ComposerPlaceTile(place: place, onRemove: removePendingPlace)
            }
        }
        .modifier(KernelLocalKeepPort(files: $kernelKeepFiles))
    }

    // MARK: - Attachment Preview Tile
    //
    // La tuile vit chez elle (`ConversationPendingAttachmentTile`) ; la racine
    // ne lui remet que son plateau, son lecteur et ses gestes. Un vocal se lit
    // depuis sa tuile sans ouvrir l'éditeur (#7171).
    func attachmentPreviewTile(_ attachment: MessageAttachment) -> some View {
        ConversationPendingAttachmentTile(
            attachment: attachment,
            thumbnail: composerState.pendingThumbnails[attachment.id],
            fileURL: composerState.pendingMediaFiles[attachment.id],
            player: pendingAudioPlayer,
            onTap: { handleAttachmentPreviewTap(attachment) },
            onRemove: { removePendingAttachment(attachment) },
            onKeepInKernel: kernelKeepAction(for: attachment),
            onToggleAudio: {
                PendingAudioPlayback(player: pendingAudioPlayer)
                    .toggle(attachmentId: attachment.id, fileURL: composerState.pendingMediaFiles[attachment.id])
            }
        )
    }

    /// « Ajouter au Kernel » d'une pièce en attente (#23117) : image, son, document ou vidéo dont le fichier est
    /// sur l'appareil, pour un lecteur inscrit du fil qui a un Kernel. Absent sinon (un lieu, une pièce encore en préparation).
    private func kernelKeepAction(for attachment: MessageAttachment) -> (() -> Void)? {
        let file = composerState.pendingMediaFiles[attachment.id]
        guard KernelPendingKeep.offers(type: attachment.type, file: file, viewerIsRegistered: menuAuthority.viewer.isRegistered,
                                       kernelAvailable: KernelEntryAvailability.isAvailable()),
              let url = file else { return nil }
        let name = attachment.originalName.isEmpty ? url.lastPathComponent : attachment.originalName
        return {
            HapticFeedback.light()
            kernelKeepFiles = [KernelLocalFile(url: url, name: name, mimeType: attachment.mimeType)]
        }
    }

    /// Removes a staged attachment: drops it from the tray, deletes its temp
    /// file, and stops playback if it was the currently-playing audio note.
    /// Shared by the tile's delete button and its long-press menu action.
    private func removePendingAttachment(_ attachment: MessageAttachment) {
        HapticFeedback.light()
        detachPendingPieces([attachment.id])
    }

    /// Retire des pièces de la zone, prêtes ou en préparation, avec leurs
    /// fichiers et leurs vignettes. Le retrait d'un toucher et le décochage
    /// dans le sélecteur système (#9697) passent tous deux par ici.
    func detachPendingPieces(_ ids: [String]) {
        let gone = Set(ids)
        guard !gone.isEmpty else { return }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            if pendingAudioPlayer.isPlaying { pendingAudioPlayer.stop() }
            composerState.pendingAttachments.removeAll { gone.contains($0.id) }
            composerState.preparingAttachments.removeAll { gone.contains($0.id) }
            for id in gone {
                if let url = composerState.pendingMediaFiles.removeValue(forKey: id) {
                    try? FileManager.default.removeItem(at: url)
                }
                composerState.pendingThumbnails.removeValue(forKey: id)
            }
            composerState.kernelPieceIds.subtract(gone)
        }
    }

    // MARK: - Preparation Cancellation
    func cancelPreparation(_ prep: PreparingAttachment) {
        // Mark the in-flight prep as failed so any waiter resumes immediately
        // and the observation task drops it from `preparingAttachments`. The
        // Task spawned inside `AttachmentPreparationService` keeps running but
        // can no longer write back because the handle is gone from state.
        composerState.preparingAttachments.removeAll { $0.id == prep.id }
    }

    // MARK: - Attachment Preview Tap Handler
    func handleAttachmentPreviewTap(_ attachment: MessageAttachment) {
        switch attachment.type {
        case .image, .video:
            openPieceRetouch(attachment.id)
        case .audio:
            if let url = composerState.pendingMediaFiles[attachment.id] {
                scrollState.audioToEdit = PendingAudioEdit(id: attachment.id, url: url)
            }
        default:
            break
        }
    }

    private func removePendingPlace() {
        HapticFeedback.light()
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            composerState.pendingPlace = nil
        }
    }

    // See ConversationView+AttachmentHandlers.swift for: startRecording, stopAndPreviewRecording, stopAndSendRecording, sendMessageWithAttachments, handlePhotoSelection, generateVideoThumbnail, handleFileImport, getFileSize, handleCameraCapture, sendMessage
}

/// Un sticker choisi dans le tiroir : sa tuile le montre, son ✕ le retire.
struct PendingStickerTile: View {
    let pending: PendingSticker
    let tint: String
    let onRemove: () -> Void

    var body: some View {
        let label = String(localized: "attachment.sticker", defaultValue: "Sticker", bundle: .main)
        ComposerAttachmentTile(
            thumbnail: pending.image, tint: tint, typeGlyph: "face.smiling", centerGlyph: nil, label: label,
            tapAccessibilityLabel: label,
            removeAccessibilityLabel: String(localized: "conversation.view.composer.delete_attachment", defaultValue: "Supprimer \(label)", bundle: .main),
            onTap: nil,
            onRemove: {
                HapticFeedback.light()
                onRemove()
            }
        )
    }
}
