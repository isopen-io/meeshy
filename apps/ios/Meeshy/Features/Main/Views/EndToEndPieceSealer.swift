import AVFoundation
import Foundation
import MeeshyE2EE
import MeeshySDK
import os

/// Une pièce à chiffrer sur l'appareil : son fichier CLAIR, et ce que son
/// pointeur dira d'elle aux seuls appareils destinataires (#10789).
nonisolated struct EndToEndPieceSource: Sendable, Equatable {
    let localId: String
    let fileURL: URL
    let contentType: String
    let fileName: String?
    let kind: E2EEAttachmentPointer.Kind
    let width: Int?
    let height: Int?
    let durationMs: Int?
    let thumbHash: String?
    /// L'affiche d'une vidéo ou la vignette d'une photo, en JPEG : chiffrée à part, sous sa propre clé.
    let thumbnailJPEG: Data?
    /// La transcription faite SUR L'APPAREIL d'un vocal : elle voyage dans le pointeur, jamais au serveur.
    let transcript: E2EEAttachmentPointer.Transcript?

    static func kind(of attachment: MeeshyMessageAttachment) -> E2EEAttachmentPointer.Kind {
        switch attachment.type {
        case .image: .image
        case .video: .video
        case .audio: .audio
        case .file, .location: .file
        }
    }
}

/// Ce qui téléverse un blob DÉJÀ chiffré, et rend son identifiant serveur.
nonisolated protocol EndToEndBlobUploading: Sendable {
    func upload(blobAt fileURL: URL) async throws -> String
}

nonisolated struct TusEndToEndBlobUploader: EndToEndBlobUploading {
    let uploader: TusUploadManager
    let credential: MeeshyRequestCredential

    func upload(blobAt fileURL: URL) async throws -> String {
        try await uploader.uploadEndToEndBlob(fileURL: fileURL, credential: credential).id
    }
}

/// Chiffre et téléverse les pièces d'un message, rend leurs pointeurs.
nonisolated protocol EndToEndPieceSealing: Sendable {
    func seal(_ sources: [EndToEndPieceSource]) async throws -> [E2EEAttachmentPointer]
}

/// **Une pièce jointe d'une conversation chiffrée de bout en bout part
/// chiffrée, et seulement chiffrée** (#10789, spec § 7.1).
///
/// Pour chaque pièce : une clé neuve de 64 octets, le fichier chiffré EN FLUX
/// au format `client-v1` (`E2EEAttachmentCipher`) dans un fichier temporaire,
/// ce blob seul téléversé (`TusUploadManager.uploadEndToEndBlob` : aucun nom,
/// aucun type, aucune durée, aucun ThumbHash), puis effacé. L'affiche part
/// chiffrée à part, sous sa propre clé. Le clair reste sur cet appareil, dans
/// le dossier protégé (`EndToEndAttachmentVault.adopt`) : la bulle de
/// l'expéditeur ne retélécharge rien. Une erreur à n'importe quelle étape
/// arrête tout : aucun pointeur partiel, rien en clair. Le lieu de la prise est
/// retiré AVANT le chiffrement (`EndToEndPiecePrivacy`) : la passerelle, qui le
/// retire d'une pièce en clair, ne peut pas le faire d'un blob.
///
/// `@concurrent` : le chiffrement d'une vidéo dure ; il ne tourne jamais sur le
/// fil principal.
nonisolated struct EndToEndPieceSealer: EndToEndPieceSealing {
    let uploader: any EndToEndBlobUploading
    let vault: any EndToEndAttachmentMaterializing
    var temporaryDirectory: URL = FileManager.default.temporaryDirectory
    /// Réglages › Médias « Conserver le lieu des photos envoyées », comme une photo en clair.
    var keepsImageLocation: @Sendable () -> Bool = { OutgoingImageLocationSetting.stored() }

    @concurrent
    func seal(_ sources: [EndToEndPieceSource]) async throws -> [E2EEAttachmentPointer] {
        var pointers: [E2EEAttachmentPointer] = []
        for source in sources {
            pointers.append(try await seal(source))
        }
        return pointers
    }

    private func seal(_ source: EndToEndPieceSource) async throws -> E2EEAttachmentPointer {
        let file = try await EndToEndPiecePrivacy.fileToSeal(source, in: temporaryDirectory, keepsImageLocation: keepsImageLocation())
        let blob = temporaryDirectory.appendingPathComponent("e2ee-out-\(UUID().uuidString)")
        defer {
            try? FileManager.default.removeItem(at: blob)
            if file != source.fileURL { try? FileManager.default.removeItem(at: file) }
        }
        let secret = try E2EEAttachmentCipher.seal(fileAt: file, to: blob)
        let blobId = try await uploader.upload(blobAt: blob)
        var thumbnail: E2EEAttachmentPointer.Thumbnail?
        if let jpeg = source.thumbnailJPEG { thumbnail = try await sealThumbnail(jpeg) }
        await vault.adopt(localFile: file, secret: secret, contentType: source.contentType)
        return E2EEAttachmentPointer(
            id: blobId, key: secret.key, digest: secret.digest, size: secret.size,
            contentType: source.contentType, fileName: source.fileName, kind: source.kind,
            width: source.width, height: source.height, durationMs: source.durationMs,
            thumbHash: source.thumbHash, transcript: source.transcript, thumbnail: thumbnail
        )
    }

    private func sealThumbnail(_ jpeg: Data) async throws -> E2EEAttachmentPointer.Thumbnail {
        let sealed = try E2EEAttachmentCipher.seal(jpeg)
        let blob = temporaryDirectory.appendingPathComponent("e2ee-thumb-\(UUID().uuidString)")
        let clear = temporaryDirectory.appendingPathComponent("e2ee-thumb-clear-\(UUID().uuidString).jpg")
        defer { [blob, clear].forEach { try? FileManager.default.removeItem(at: $0) } }
        try sealed.blob.write(to: blob)
        let blobId = try await uploader.upload(blobAt: blob)
        try jpeg.write(to: clear, options: .completeFileProtection)
        await vault.adopt(localFile: clear, secret: sealed.secret, contentType: "image/jpeg")
        return E2EEAttachmentPointer.Thumbnail(
            id: blobId, key: sealed.secret.key, digest: sealed.secret.digest, size: sealed.secret.size, contentType: "image/jpeg"
        )
    }

    /// L'envoi réel : la porte TUS de l'app, au nom de la session. `nil` sans origine ni session.
    @MainActor
    static func live() -> EndToEndPieceSealer? {
        guard let baseURL = URL(string: MeeshyConfig.shared.serverOrigin),
              let credential = APIClient.shared.requestCredential else { return nil }
        return EndToEndPieceSealer(
            uploader: TusEndToEndBlobUploader(uploader: TusUploadManager(baseURL: baseURL), credential: credential),
            vault: EndToEndAttachmentVault.shared
        )
    }
}

/// **Le lieu de la prise ne part pas dans une pièce chiffrée** (#10789). Une photo ou une vidéo venue de Fichiers arrive telle quelle au
/// scelleur ; en clair, la passerelle retire ses métadonnées, sur un blob elle ne
/// peut rien. L'appareil le fait donc, sur une COPIE de travail : l'image perd
/// son lieu sans perdre un pixel, la vidéo ISO (MP4, QuickTime) se remultiplexe
/// sans se ré-encoder avec ses seules pistes d'image et de son. Un lieu qui ne
/// se retire pas arrête l'envoi (fail-closed). Un conteneur qu'iOS n'ouvre pas
/// (WebM, Matroska) part tel quel : aucune API du système ne le réécrit.
nonisolated enum EndToEndPiecePrivacy {
    enum Refusal: Error, Equatable { case locationKept, unreadableVideo }

    /// Le fichier à chiffrer : l'original s'il n'a rien à perdre, sinon une copie nettoyée que l'appelant efface.
    static func fileToSeal(_ source: EndToEndPieceSource, in directory: URL, keepsImageLocation: Bool) async throws -> URL {
        switch source.kind {
        case .image:
            guard !keepsImageLocation else { return source.fileURL }
            return try imageWithoutLocation(source.fileURL, in: directory)
        case .video:
            guard isISOMedia(source.fileURL) else { return source.fileURL }
            return try await videoWithoutMetadata(source, in: directory)
        case .audio, .file:
            return source.fileURL
        }
    }

    private static func workingCopy(in directory: URL, extension ext: String) -> URL {
        let name = "e2ee-clean-\(UUID().uuidString)"
        return directory.appendingPathComponent(ext.isEmpty ? name : "\(name).\(ext)")
    }

    private static func imageWithoutLocation(_ original: URL, in directory: URL) throws -> URL {
        let copy = workingCopy(in: directory, extension: original.pathExtension)
        try FileManager.default.copyItem(at: original, to: copy)
        try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUnlessOpen], ofItemAtPath: copy.path)
        guard OutgoingImageLocationRemoval.removeLocation(fromFileAt: copy) != .failed else {
            try? FileManager.default.removeItem(at: copy)
            throw Refusal.locationKept
        }
        return copy
    }

    /// La famille ISO-BMFF : une boîte connue dès le cinquième octet.
    private static func isISOMedia(_ file: URL) -> Bool {
        guard let handle = try? FileHandle(forReadingFrom: file) else { return false }
        defer { try? handle.close() }
        guard let head = try? handle.read(upToCount: 8), head.count == 8 else { return false }
        return ["ftyp", "moov", "mdat", "wide", "free", "skip"].contains(String(decoding: head.suffix(4), as: UTF8.self))
    }

    private static func videoWithoutMetadata(_ source: EndToEndPieceSource, in directory: URL) async throws -> URL {
        let asset = AVURLAsset(url: source.fileURL)
        let composition = AVMutableComposition()
        for type in [AVMediaType.video, .audio] {
            for track in try await asset.loadTracks(withMediaType: type) {
                let range = try await track.load(.timeRange)
                guard let copy = composition.addMutableTrack(withMediaType: type, preferredTrackID: kCMPersistentTrackID_Invalid) else {
                    throw Refusal.unreadableVideo
                }
                try copy.insertTimeRange(range, of: track, at: range.start)
                if type == .video { copy.preferredTransform = try await track.load(.preferredTransform) }
            }
        }
        guard !composition.tracks(withMediaType: .video).isEmpty,
              let session = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetPassthrough) else {
            throw Refusal.unreadableVideo
        }
        let isQuickTime = source.contentType.lowercased() == "video/quicktime"
        let output = workingCopy(in: directory, extension: isQuickTime ? "mov" : "mp4")
        session.outputURL = output
        session.outputFileType = isQuickTime ? .mov : .mp4
        session.metadataItemFilter = .forSharing()
        session.shouldOptimizeForNetworkUse = true
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            session.exportAsynchronously { continuation.resume() }
        }
        guard session.status == .completed, try await !carriesLocation(output) else {
            try? FileManager.default.removeItem(at: output)
            throw Refusal.locationKept
        }
        try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUnlessOpen], ofItemAtPath: output.path)
        return output
    }

    private static func carriesLocation(_ file: URL) async throws -> Bool {
        let identifiers: Set<AVMetadataIdentifier> = [
            .commonIdentifierLocation, .quickTimeMetadataLocationISO6709,
            .quickTimeUserDataLocationISO6709, .identifier3GPUserDataLocation,
        ]
        return try await AVURLAsset(url: file).load(.metadata).contains { item in
            item.commonKey == .commonKeyLocation || item.identifier.map(identifiers.contains) == true
        }
    }
}
