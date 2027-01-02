import UIKit
import Combine
import MeeshySDK
import MeeshyUI

nonisolated struct MediaGroupUploadItem: Sendable, Equatable {
    let attachmentId: String
    let isAudio: Bool
    let isImage: Bool
    let fileURL: URL
    let mimeType: String
    let thumbHash: String?
    let transcription: TusUploadTranscriptionMetadata?
    let capturedInApp: Bool
    var provenance: UploadProvenance = .none
    /// Le nom choisi par l'auteur (`originalName`), jamais celui de la copie
    /// temporaire `file_<UUID>_…` que l'import fabrique (#11166). `nil` : le
    /// téléverseur prend le nom du fichier.
    let fileName: String?
}

extension MediaGroupUploadItem {

    /// Les pièces qui vont réellement monter : une pièce sans fichier est écartée,
    /// l'ordre du composeur est conservé, un groupe audio part toujours en `audio/mp4`.
    static func items(
        for send: OutgoingMediaGroup,
        mediaFiles: [String: URL],
        thumbnails: [String: UIImage],
        transcriptions: [String: MessageTranscription]
    ) -> [MediaGroupUploadItem] {
        let isAudioGroup = send.group.kind == .audio
        return send.group.attachments.compactMap { attachment in
            guard let fileURL = mediaFiles[attachment.id] else { return nil }
            return MediaGroupUploadItem(
                attachmentId: attachment.id,
                isAudio: isAudioGroup,
                isImage: !isAudioGroup && attachment.type == .image,
                fileURL: fileURL,
                mimeType: isAudioGroup ? "audio/mp4" : attachment.mimeType,
                thumbHash: attachment.thumbHash ?? thumbnails[attachment.id]?.toThumbHash(),
                transcription: transcriptions[attachment.id]?.tusUploadMetadata,
                capturedInApp: attachment.capturedInApp,
                provenance: provenance(of: attachment),
                fileName: chosenName(of: attachment, sentAs: fileURL)
            )
        }
    }

    /// Ce que la pièce déclare de sa naissance : son origine (une capture ancienne sans origine vaut
    /// `captured`) et la nature de son audio, téléversées en ligne comme au rejeu de la file.
    static func provenance(of attachment: MeeshyMessageAttachment) -> UploadProvenance {
        UploadProvenance(
            origin: attachment.origin ?? (attachment.capturedInApp ? .captured : nil),
            audioKind: attachment.audioKind
        )
    }

    /// Le nom d'origine ne voyage que s'il décrit les octets envoyés : le
    /// serveur en tire l'extension du fichier stocké. Une pièce réencodée sous
    /// une autre extension garde le nom de son fichier.
    static func chosenName(of attachment: MeeshyMessageAttachment, sentAs fileURL: URL) -> String? {
        let name = attachment.originalName
        guard !name.isEmpty,
              (name as NSString).pathExtension.lowercased() == fileURL.pathExtension.lowercased() else { return nil }
        return name
    }
}

struct UploadedMediaGroup {
    let ids: [String]
    let attachments: [MeeshyMessageAttachment]
}

@MainActor
protocol MediaGroupUploading {
    func upload(
        _ send: OutgoingMediaGroup,
        items: [MediaGroupUploadItem],
        currentUserId: String,
        didPromote: @MainActor (_ localAttachmentId: String, _ serverAttachmentId: String) -> Void
    ) async throws -> UploadedMediaGroup
}

struct TusMediaGroupUploader: MediaGroupUploading {
    let uploader: TusUploadManager
    let credential: MeeshyRequestCredential
    let thumbnails: [String: UIImage]
    /// Un envoi qui disparaît (vue unique, éphémère) ne laisse aucune copie sur l'appareil (#25229).
    var keepsLocalCopies = true

    /// Upload PARALLÈLE borné par l'acteur (`maxConcurrent`). Seules des valeurs `Sendable`
    /// franchissent la frontière de tâche ; l'amorçage des caches, qui touche `UIImage` et
    /// `CacheCoordinator`, reste SÉQUENTIEL en aval et ne tient qu'un fichier en mémoire.
    /// La première erreur sort du groupe : l'appelant renvoie le groupe entier vers l'outbox.
    func upload(
        _ send: OutgoingMediaGroup,
        items: [MediaGroupUploadItem],
        currentUserId: String,
        didPromote: @MainActor (String, String) -> Void
    ) async throws -> UploadedMediaGroup {
        let uploader = self.uploader
        let credential = self.credential
        // Le serveur peut encore refuser le message : la copie d'une pièce du Kernel resterait ici sans lui (#26581).
        // Accepté, l'accusé la range sous son adresse, comme toute autre.
        let keepsLocalCopies = self.keepsLocalCopies && !send.carriesKernelPiece
        let plannedBytes = items.reduce(Int64(0)) { $0 + TusMediaGroupUploader.fileSize(of: $1.fileURL) }
        await uploader.setExpectedBatch(totalFiles: items.count, totalBytes: plannedBytes)

        let results = try await OrderedParallelUpload.run(items) { item in
            try await MessageAttachmentUpload.uploadMessageAttachment(
                with: uploader, fileURL: item.fileURL, mimeType: item.mimeType, credential: credential,
                thumbHash: item.thumbHash, transcription: item.transcription,
                capturedInApp: item.capturedInApp, provenance: item.provenance, fileName: item.fileName,
                progressTag: PieceTransferLaw.uploadKey(ofFile: item.fileURL), keepsLocalCopy: keepsLocalCopies
            )
        }

        var attachments: [MeeshyMessageAttachment] = []
        for (item, result) in zip(items, results) {
            await seedCaches(for: item, result: result, fromKernel: send.carriesKernelPiece)
            attachments.append(PreparationTracking.promoted(
                result.toMessageAttachment(uploadedBy: currentUserId), capturedInApp: item.capturedInApp,
                origin: item.provenance.origin, audioKind: item.provenance.audioKind))
            didPromote(item.attachmentId, result.id)
        }
        return UploadedMediaGroup(ids: results.map(\.id), attachments: attachments)
    }

    private static func fileSize(of url: URL) -> Int64 {
        let size = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.size] as? Int64
        return size ?? 0
    }

    /// Le fichier est DÉJÀ dans le cache typé, copié par `TusUploadManager` sous la clé de
    /// rendu : aucun octet n'est relu. L'aperçu de la bulle optimiste change seulement de clé.
    /// Une pièce du Kernel n'y met rien : son message peut encore être refusé.
    private func seedCaches(for item: MediaGroupUploadItem, result: TusUploadResult, fromKernel: Bool) async {
        // #25459 — le ratio d'affichage mesuré sur la vidéo locale suit l'adresse servie : la bulle qui
        // change d'URL à l'accusé garde la forme qu'elle a déjà, sans remesurer l'asset.
        if let ratio = VideoDisplayAspectCache.memorized(for: item.fileURL.absoluteString) {
            VideoDisplayAspectCache.memorize(ratio, for: result.fileUrl)
        }
        guard !fromKernel else { return }
        let renderKey = TusUploadManager.renderCacheKey(forFileUrl: result.fileUrl)
        if item.isAudio, keepsLocalCopies {
            await CacheCoordinator.shared.audio.seed(copyingLocalFile: item.fileURL, for: item.fileURL.absoluteString)
        }
        if item.isImage, let preview = DiskCacheStore.cachedImage(for: item.fileURL.absoluteString) {
            DiskCacheStore.cacheImageForPreview(preview, key: renderKey)
        }
        guard !item.isAudio, let poster = thumbnails[item.attachmentId] else { return }
        let videoUrl = item.mimeType.hasPrefix("video/") ? result.fileUrl : nil
        await SentPosterCache.seed(poster, videoUrl: videoUrl, servedThumbnailUrl: result.thumbnailUrl, keepsCopy: keepsLocalCopies)
    }
}

/// **L'affiche d'une pièce envoyée reste sur l'appareil** (#25459) : sous l'adresse de la vidéo,
/// que le serveur ait fabriqué une vignette ou non, et sous celle de la vignette servie,
/// dans le rayon que la bulle lit.
enum SentPosterCache {
    static func seed(_ poster: UIImage, videoUrl: String?, servedThumbnailUrl: String?, keepsCopy: Bool) async {
        let ownKey = videoUrl.map { "thumb:" + TusUploadManager.renderCacheKey(forFileUrl: $0) }
        let servedKey = servedThumbnailUrl.map { TusUploadManager.renderCacheKey(forFileUrl: $0) }
        for key in [ownKey, servedKey].compactMap({ $0 }) {
            DiskCacheStore.cacheImageForPreview(poster, key: key)
        }
        guard keepsCopy, let data = await ImageCompressor.jpegOffMain(poster, quality: 0.8) else { return }
        if let ownKey { await CacheCoordinator.shared.thumbnails.store(data, for: ownKey) }
        if let servedKey { await CacheCoordinator.shared.images.store(data, for: servedKey) }
    }
}

/// **L'envoi d'une pièce de MESSAGE** (#11291) : un HEIC part tel quel et
/// repart en JPEG q 0,92 si le serveur le refuse ou ne le convertit pas
/// (`HEICUploadFallback`). Les envois de post, de story et de commentaire
/// restent sur `uploadFile` : leurs photos sont déjà en JPEG de compatibilité.
///
/// `@concurrent` : la variante JPEG se lit et s'encode hors du fil principal
/// ET hors de l'acteur d'envoi, qui sert les autres pièces du groupe pendant ce temps.
nonisolated enum MessageAttachmentUpload {
    @concurrent
    static func uploadMessageAttachment(
        with uploader: TusUploadManager, fileURL: URL, mimeType: String, credential: MeeshyRequestCredential,
        thumbHash: String? = nil, transcription: TusUploadTranscriptionMetadata? = nil,
        capturedInApp: Bool = false, provenance: UploadProvenance = .none, fileName: String? = nil,
        progressTag: String? = nil, keepsLocalCopy: Bool = true
    ) async throws -> TusUploadResult {
        let jpegFileName = fileName.map(Self.jpegFileName)
        return try await HEICUploadFallback.upload(
            fileURL: fileURL, mimeType: mimeType, keepsLocation: OutgoingImageLocationSetting.stored(),
            servedMimeType: { $0.mimeType }
        ) { sentURL, sentMimeType in
            try await uploader.uploadFile(
                fileURL: sentURL, mimeType: sentMimeType, credential: credential, thumbHash: thumbHash,
                transcription: transcription, capturedInApp: capturedInApp, provenance: provenance,
                fileName: sentMimeType == mimeType ? fileName : jpegFileName,
                progressTag: progressTag, keepsLocalCopy: keepsLocalCopy
            )
        }
    }

    static func jpegFileName(from name: String) -> String {
        (name as NSString).deletingPathExtension + ".jpg"
    }
}
