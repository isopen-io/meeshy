import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - Les groupes de pièces d'un envoi, prêts pour la phase optimiste ET l'upload
//
// Extrait de `ConversationView+AttachmentHandlers.swift` (cohésion) : la liste
// est construite UNE fois, et la phase optimiste comme la phase d'upload
// l'itèrent, de sorte que les `tempId` ne se désynchronisent jamais (un groupe
// sans pièce locale est exclu des DEUX phases, pas seulement de l'insert).

/// Un groupe média du plan, apparié à son `tempId` stable.
struct OutgoingMediaGroup {
    let group: MultiAttachmentSendPlanner.PlannedMessage
    let tempId: String
    let locals: [MeeshyMessageAttachment]   // non-empty; already cache-seeded
    /// Le groupe porte une pièce sortie du Kernel (#22449) : elle ne part
    /// qu'en ligne, jamais recopiée dans l'outbox durable sous Documents.
    var carriesKernelPiece = false

    /// Les photos qui partent se relisent quelques-unes à la fois, jamais tout le lot (#26988).
    private static let seedLane = BoundedLane()

    /// Construit la liste des groupes envoyables. Les effets de bord (amorçage
    /// du cache d'images) ont lieu ICI, une seule fois.
    static func sendable(
        plan: [MultiAttachmentSendPlanner.PlannedMessage],
        mediaFiles: [String: URL],
        thumbnails: [String: UIImage],
        currentUserId: String,
        senderColor: String,
        kernelPieceIds: Set<String> = [],
        pending: EndToEndPendingPieces? = nil
    ) -> [OutgoingMediaGroup] {
        plan.filter { $0.kind != .text }.compactMap { group in
            let shown = Set(group.attachments.prefix(OptimisticVideoThumbnail.writtenAtOnce).map(\.id))
            let locals: [MeeshyMessageAttachment] = group.attachments.compactMap { att in
                guard let fileURL = mediaFiles[att.id] else { return nil }
                let isImage = att.mimeType.hasPrefix("image/")
                // #10789 — en E2EE, aucun clair ne gagne le cache d'images : la bulle
                // optimiste lit son fichier local (`file://`) directement. Une photo du Kernel
                // de même : le cache lui survivrait sur l'appareil (#26581).
                if isImage, pending == nil, !kernelPieceIds.contains(att.id) {
                    // Seed in-memory NSCache + on-disk image cache so the
                    // optimistic bubble keeps the picture across navigation
                    // until the server `message:new` reconciliation lands.
                    // L'aperçu du plateau est posé SYNCHRONE dans le cache décodé : la
                    // bulle, rendue dans le tour qui suit le tap, le trouve au premier
                    // rendu. La relecture plein format, elle, quitte le MainActor
                    // (readAttachmentFileBytes) — un `Data(contentsOf:)` ici gelait l'UI
                    // pendant toute la lecture de chaque photo.
                    let persistKey = fileURL.absoluteString
                    if let preview = thumbnails[att.id] {
                        DiskCacheStore.cacheImageForPreview(preview, key: persistKey)
                    }
                    Task {
                        await seedLane.run {
                            guard let data = await OutgoingAttachmentRules.readAttachmentFileBytes(fileURL),
                                  let image = UIImage(data: data) else { return }
                            DiskCacheStore.cacheImageForPreview(image, key: persistKey)
                            await CacheCoordinator.shared.images.save(data, for: persistKey)
                        }
                    }
                }
                // Une vidéo ne se décode pas comme une image fixe : sa vignette devient un
                // petit FICHIER local (clé du cache amorcée en synchrone) que la bulle lit
                // comme celle d'une photo, et le ThumbHash vient de la préparation.
                let optimisticThumbHash = att.thumbHash ?? (isImage ? nil : thumbnails[att.id]?.toThumbHash())
                let optimisticThumbnailUrl = isImage
                    ? fileURL.absoluteString
                    : thumbnails[att.id].flatMap { OptimisticVideoThumbnail.writeFile($0, attachmentId: att.id, pending: pending, isKernelPiece: kernelPieceIds.contains(att.id),
                                                                                      waits: !shown.contains(att.id)) }
                return MeeshyMessageAttachment(
                    id: att.id,
                    // Le NOM et le POIDS voyagent avec la bulle optimiste. Sans
                    // eux, `DocumentViewerView` retombe sur le libellé du type
                    // (« PDF ») et n'affiche AUCUNE taille : le document envoyé
                    // s'affichait « Document », puis sautait à son vrai nom à
                    // l'écho serveur — un saut de contenu, là où la demande
                    // veut « comme si tout était instantané ». La pièce en
                    // attente les porte déjà (`appendPendingFileAttachment`).
                    fileName: att.fileName,
                    originalName: att.originalName,
                    mimeType: att.mimeType.isEmpty ? "application/octet-stream" : att.mimeType,
                    fileSize: att.fileSize,
                    fileUrl: fileURL.absoluteString,
                    width: att.width,
                    height: att.height,
                    thumbnailUrl: optimisticThumbnailUrl,
                    thumbHash: optimisticThumbHash,
                    duration: att.duration,
                    uploadedBy: currentUserId,
                    thumbnailColor: senderColor
                )
            }
            guard !locals.isEmpty else { return nil }
            // Phase 4 §6.2 — `cid_<uuid v4 lowercase>` so the gateway accepts
            // the value as `clientMessageId` (the legacy `temp_<UUID>` prefix
            // fails the strict wire regex).
            return OutgoingMediaGroup(
                group: group, tempId: ClientMessageId.generate(), locals: locals,
                carriesKernelPiece: group.attachments.contains { kernelPieceIds.contains($0.id) }
            )
        }
    }
}

/// La vignette d'une vidéo qui part : un petit JPEG sous `tmp`, adressé `file://`, que la bulle
/// optimiste lit comme `thumbnailUrl` jusqu'à l'écho. Le cache décodé est amorcé sous la même
/// clé, de sorte que le premier rendu n'attend aucune lecture disque. Dans une conversation
/// chiffrée de bout en bout (`pending`), il attend dans le dossier protégé des pièces, et part
/// avec elles ; celle d'une vidéo du Kernel reste dans le dossier de ses copies (#26581).
enum OptimisticVideoThumbnail {
    /// Les affiches que la bulle montre d'emblée. Encoder celles de tout un lot au toucher figerait l'écran (#26988).
    static let writtenAtOnce = 8
    private static let lane = BoundedLane()

    /// `waits` : l'affiche s'écrit derrière, hors du fil principal ; son adresse vaut dès maintenant.
    static func writeFile(_ image: UIImage, attachmentId: String, pending: EndToEndPendingPieces? = nil, isKernelPiece: Bool = false,
                          waits: Bool = false) -> String? {
        if waits, pending == nil, !isKernelPiece { return writeLater(image, attachmentId: attachmentId) }
        guard let data = image.jpegData(compressionQuality: 0.8) else { return nil }
        let url: URL
        if let pending {
            guard let held = pending.hold(data, extension: "jpg") else { return nil }
            url = held
        } else {
            do {
                let folder = try isKernelPiece ? KernelExitFile.home() : FileManager.default.temporaryDirectory
                url = folder.appendingPathComponent(name(of: attachmentId))
                try data.write(to: url, options: isKernelPiece ? [.atomic, .completeFileProtection] : .atomic)
            } catch { return nil }
        }
        let key = url.absoluteString
        DiskCacheStore.cacheImageForPreview(image, key: key)
        return key
    }

    private static func name(of attachmentId: String) -> String { "optimistic-thumb-\(attachmentId).jpg" }

    private static func writeLater(_ image: UIImage, attachmentId: String) -> String {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name(of: attachmentId))
        Task {
            await lane.run {
                guard let data = await ImageCompressor.jpegOffMain(image, quality: 0.8) else { return }
                await write(data, to: url)
            }
        }
        return url.absoluteString
    }

    @concurrent
    private static func write(_ data: Data, to url: URL) async {
        try? data.write(to: url, options: .atomic)
    }
}
