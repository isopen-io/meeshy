import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - PieceDownloadOverlay — le téléchargement d'une carte document (#25139)

/// L'anneau de TÉLÉCHARGEMENT d'une carte document : la même vue que l'envoi
/// (`PieceTransferBadge`), à la même place (`PieceUploadOverlay` ne s'y pose
/// jamais en même temps : une pièce locale monte, une pièce servie descend).
/// Toucher la carte rapatrie le fichier dans le cache des documents ; toucher
/// l'anneau annule. Une carte qui n'est pas un document (carte de visite,
/// code) reste intacte.
struct PieceDownloadOverlay: ViewModifier {
    let attachment: MessageAttachment
    let accentColor: String
    let enabled: Bool

    func body(content: Content) -> some View {
        if enabled {
            content.modifier(PieceDownloadHost(attachment: attachment, accentColor: accentColor))
        } else {
            content
        }
    }
}

private struct PieceDownloadHost: ViewModifier {
    let attachment: MessageAttachment
    let accentColor: String

    @StateObject private var downloader = AttachmentDownloader()

    private var state: PieceTransferState {
        guard downloader.isDownloading else { return .idle }
        return PieceTransferLaw.state(
            isLocalFile: false,
            sendFailed: false,
            upload: nil,
            download: PieceDownloadLaw.bytes(
                downloaded: downloader.downloadedBytes,
                total: downloader.totalBytes,
                declaredSize: Int64(attachment.fileSize)
            )
        )
    }

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .topTrailing) {
                PieceTransferBadge(
                    state: state,
                    accent: Color(hex: accentColor),
                    layout: .inline,
                    isCancellable: true,
                    onCancel: { downloader.cancel() }
                )
            }
            .simultaneousGesture(TapGesture().onEnded { startIfNeeded() })
            .task(id: attachment.fileUrl) { await downloader.checkCache(attachment) }
    }

    private func startIfNeeded() {
        guard PieceDownloadLaw.documentTapStartsDownload(
            fileUrl: attachment.fileUrl,
            isOnDevice: AttachmentDownloadCenter.isOnDevice(attachment),
            isCached: downloader.isCached,
            isDownloading: downloader.isDownloading
        ) else { return }
        downloader.startDocument(attachment: attachment, origin: .manual)
    }
}

// MARK: - ArrivingDocument — la fiche plein écran attend sa copie (#26860)

/// La fiche d'un document montre l'avancée de SON téléchargement, le même que celui de la
/// carte, puis lit la copie de l'appareil : le fichier ne se télécharge qu'une fois, et une
/// coupure se reprend là où elle s'est arrêtée.
struct ArrivingDocument: View {
    let sheet: DocumentFullSheet

    @StateObject private var downloader = AttachmentDownloader()
    @State private var hasAsked = false

    private var arrival: DocumentArrival? {
        PieceDownloadLaw.documentArrival(
            readsFromDevice: sheet.readsFromDevice,
            isOnDevice: downloader.isCached || AttachmentDownloadCenter.isOnDevice(sheet.attachment),
            hasAsked: hasAsked,
            isDownloading: downloader.isDownloading,
            bytes: PieceDownloadLaw.bytes(
                downloaded: downloader.downloadedBytes,
                total: downloader.totalBytes,
                declaredSize: Int64(sheet.attachment.fileSize)
            )
        )
    }

    var body: some View {
        sheet.awaiting(arrival, resume: ask)
            .task(id: sheet.attachment.fileUrl) {
                await downloader.checkCache(sheet.attachment)
                ask()
            }
    }

    private func ask() {
        guard sheet.readsFromDevice else { return }
        downloader.startDocument(attachment: sheet.attachment, origin: .manual)
        hasAsked = true
    }
}
