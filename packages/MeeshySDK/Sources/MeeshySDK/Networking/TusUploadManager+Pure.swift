import Foundation
import CryptoKit
import os

extension TusUploadManager {
    /// Local-first cache seed : copie le fichier source qu'on vient d'uploader
    /// dans le `DiskCacheStore` typé (image/vidéo/audio) selon le MIME, sous la
    /// clé de RENDU (`renderCacheKey`). Non-destructif (la source reste pour le
    /// caller, ex. un asset encore référencé par la preview live). Idempotent.
    /// Un MIME non-média (document…) est ignoré. C'est ce qui garantit que
    /// l'auteur joue ses propres stories / pièces jointes depuis le disque,
    /// offline, sans jamais re-télécharger un média qu'il possède déjà
    /// localement. C'est l'UNIQUE ensemencement après upload (#9875) : une copie
    /// de fichier (un clone sur APFS), jamais une relecture des octets en mémoire.
    static func seedMediaCache(localFile: URL, result: TusUploadResult) async {
        let mime = result.mimeType
        let store: DiskCacheStore
        if mime.hasPrefix("image/") {
            store = CacheCoordinator.shared.images
        } else if mime.hasPrefix("video/") {
            store = CacheCoordinator.shared.video
        } else if mime.hasPrefix("audio/") {
            store = CacheCoordinator.shared.audio
        } else {
            store = CacheCoordinator.shared.documents
        }
        await store.seed(copyingLocalFile: localFile, for: renderCacheKey(forFileUrl: result.fileUrl))
    }

    /// La clé sous laquelle les lecteurs cherchent un média : l'adresse
    /// RÉSOLUE (`MeeshyConfig.resolveMediaURL`), jamais la clé de stockage que
    /// la passerelle rend dans `fileUrl` depuis #4324 (#9839). La bulle de
    /// l'expéditeur, le lecteur audio et les stories résolvent tous ainsi.
    public static func renderCacheKey(forFileUrl fileUrl: String) -> String {
        MeeshyConfig.resolveMediaURL(fileUrl)?.absoluteString ?? fileUrl
    }

    /// La pièce jointe que rend le dernier tronçon. `nil` quand le corps est vide, ne la porte pas ou ne se lit pas : le
    /// fichier EST monté côté serveur, et sans cette trace il se remonterait en entier et en silence.
    static func finishedAttachment(in body: Data) -> TusUploadResult? {
        struct Finish: Decodable {
            struct Payload: Decodable { let attachment: TusUploadResult }
            let success: Bool
            let data: Payload?
        }
        guard !body.isEmpty else { return nil }
        do {
            if let attachment = try JSONDecoder().decode(Finish.self, from: body).data?.attachment { return attachment }
            logger.error("TUS finish body decoded but carried no attachment — upload succeeded server-side, client will retry the whole file")
        } catch {
            logger.error("TUS finish body undecodable — upload succeeded server-side, client will retry the whole file: \(error.localizedDescription, privacy: .public)")
        }
        return nil
    }

    /// Les octets d'une pièce pendant son tronçon : ce que le serveur a accepté (`chunkOffset`) plus
    /// ce que le tronçon en vol a déjà écrit, sans jamais dépasser le fichier.
    nonisolated static func inFlightBytes(chunkOffset: Int64, sent: Int64, fileSize: Int64) -> Int64 {
        min(chunkOffset + max(sent, 0), fileSize)
    }

    /// Le nom que le serveur garde en `originalName` : jamais celui d'une copie
    /// temporaire, quelle que soit la porte d'envoi (#11166).
    static func announcedName(declared: String?, fileURL: URL) -> String {
        let name = declared ?? fileURL.lastPathComponent
        return ImportedCopyName.chosenName(in: name) ?? name
    }

    /// La valeur d'`Upload-Metadata` à la CRÉATION d'une session : des paires
    /// `clé base64(valeur)`. `capturedinapp` ne voyage que pour une capture —
    /// le serveur lit `'true'` strictement, et son absence vaut « pas une
    /// capture » (#9775).
    static func creationMetadata(
        fileName: String,
        mimeType: String,
        uploadContext: String?,
        thumbHash: String?,
        transcription: TusUploadTranscriptionMetadata?,
        capturedInApp: Bool,
        provenance: UploadProvenance = .none,
        blobDigest: String? = nil
    ) -> String {
        let encode = { (value: String) in Data(value.utf8).base64EncodedString() }
        // #10789 — un blob chiffré de bout en bout : sa liste blanche, et rien d'autre.
        if uploadContext == endToEndBlobContext {
            return [
                "filename \(encode(endToEndBlobFileName))",
                "filetype \(encode(endToEndBlobMimeType))",
                "uploadcontext \(encode(endToEndBlobContext))",
                blobDigest.map { "digest \(encode($0))" },
            ].compactMap { $0 }.joined(separator: ",")
        }
        let declared = provenance.tusMetadataPairs(encode: encode)
        let pairs: [String?] = [
            "filename \(encode(fileName))",
            "filetype \(encode(mimeType))",
            uploadContext.map { "uploadcontext \(encode($0))" },
            thumbHash.map { "thumbhash \(encode($0))" },
            transcription?.uploadMetadataValue().map { "transcription \($0)" },
            capturedInApp ? "capturedinapp \(encode("true"))" : nil,
        ]
        return (pairs.compactMap { $0 } + declared).joined(separator: ",")
    }

    /// Streaming buffer size for the SHA-256 file digest. 64 KiB is the
    /// sweet spot between syscall overhead (too small → many reads) and
    /// memory pressure under iOS background-task constraints (too large →
    /// peaks that the OS may use as an OOM trigger on suspended apps).
    /// Each `read(upToCount:)` allocates a fresh `Data` that we drain into
    /// `SHA256` and release via the surrounding autoreleasepool.
    private static let hashBufferSize: Int = 64 * 1024

    /// Computes the SHA256 of the file contents and returns it as a
    /// lowercase hex string. Used as the bytewise-stable checkpoint key.
    ///
    /// Streams the file in 64 KiB chunks and folds each one into a running
    /// `SHA256` hasher, wrapping every read in an `autoreleasepool` so that
    /// the transient `Data` blocks are released immediately and not held
    /// for the entire run-loop tick. This keeps peak RSS bounded at ~64 KiB
    /// regardless of file size — required for 200-500 MB videos uploaded
    /// from `BGProcessingTask` / suspended-app contexts where iOS OOM-kills
    /// processes that touch the whole file with `Data(contentsOf:)` +
    /// `SHA256.hash(data:)`.
    ///
    /// `static` so the implementation is purely a pure I/O helper and can
    /// be exercised from tests without needing an actor hop.
    static func sha256Hex(of fileURL: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: fileURL)
        defer {
            do { try handle.close() }
            catch { logger.error("Hashing file handle leaked: \(error.localizedDescription, privacy: .public)") }
        }

        var hasher = SHA256()
        while try autoreleasepool(invoking: { () throws -> Bool in
            guard let chunk = try handle.read(upToCount: hashBufferSize),
                  !chunk.isEmpty else {
                return false
            }
            hasher.update(data: chunk)
            return true
        }) {}

        let digest = hasher.finalize()
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    /// Le condensat d'un blob, tel que la passerelle le compare : SHA-256 en base64.
    static func blobDigest(of fileURL: URL) throws -> String {
        let hex = try sha256Hex(of: fileURL)
        let bytes = stride(from: 0, to: hex.count, by: 2).compactMap { offset -> UInt8? in
            let start = hex.index(hex.startIndex, offsetBy: offset)
            return UInt8(hex[start..<hex.index(start, offsetBy: 2)], radix: 16)
        }
        return Data(bytes).base64EncodedString()
    }

    /// Pure aggregation of per-file progress into the batch-level
    /// `UploadQueueProgress`. **Permanently-failed (`.error`) files are excluded
    /// from the aggregates** (totalFiles / completedFiles / totalBytes /
    /// uploadedBytes / globalPercentage) so a single failure doesn't freeze the
    /// progress bar's count and percentage below 100% forever. The failed file
    /// stays in `files` (status `.error`) so the UI can still surface it; the
    /// message-level failure UI owns showing the actual error.
    ///
    /// `expectedTotalFiles` / `expectedTotalBytes` act as FLOORS: a sequential
    /// multi-file send adds entries to `progressMap` one at a time, so without a
    /// caller-declared batch size the totals would grow file-by-file and the bar
    /// would oscillate to 100% as each file completes. With both at `0` (default)
    /// the result is identical to inferring everything from `files`.
    nonisolated static func computeQueueProgress(
        from files: [FileUploadProgress],
        expectedTotalFiles: Int = 0,
        expectedTotalBytes: Int64 = 0
    ) -> UploadQueueProgress {
        let active = files.filter { $0.status != .error }
        let knownBytes = active.reduce(Int64(0)) { $0 + $1.fileSize }
        let uploadedBytes = active.reduce(Int64(0)) { $0 + $1.bytesUploaded }
        let completedFiles = active.filter { $0.status == .complete }.count
        let totalFiles = max(active.count, expectedTotalFiles)
        let totalBytes = max(knownBytes, expectedTotalBytes)
        return UploadQueueProgress(
            files: files, totalFiles: totalFiles, completedFiles: completedFiles,
            totalBytes: totalBytes, uploadedBytes: uploadedBytes,
            globalPercentage: totalBytes > 0 ? Double(uploadedBytes) / Double(totalBytes) * 100 : 0
        )
    }
}
