import Foundation
import MeeshySDK
import MeeshyUI

// MARK: - Production adapters

/// Cascade produit : `file://` direct → cache typé (image/vidéo/audio, avec
/// téléchargement via le funnel réseau du store) → download direct pour les
/// familles sans cache typé (documents, archives…). Miroir des chemins
/// historiques `AttachmentDownloader` / `DocumentViewerView.saveDocument`.
struct AttachmentMediaSaveResolver: MediaSaveSourceResolving {
    /// Le préfixe des temporaires que CE résolveur pose dans `tmp` — les seuls
    /// fichiers qu'un appelant a le droit de supprimer après lecture.
    nonisolated static let ownedTemporaryPrefix = "media-save-dl-"

    nonisolated static func isOwnedTemporary(_ url: URL) -> Bool {
        url.isFileURL
            && url.lastPathComponent.hasPrefix(ownedTemporaryPrefix)
            && url.deletingLastPathComponent().standardizedFileURL.path
                == FileManager.default.temporaryDirectory.standardizedFileURL.path
    }

    nonisolated static func discardOwnedTemporary(_ url: URL) {
        guard isOwnedTemporary(url) else { return }
        FileManager.default.removeItemLogging(at: url, context: "media-save kernel temporary cleanup")
    }

    func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL {
        let raw = request.remoteURLString
        if raw.hasPrefix("file://") {
            guard let url = URL(string: raw),
                  FileManager.default.fileExists(atPath: url.path) else {
                throw MediaSaveError.sourceUnavailable
            }
            return url
        }
        guard let resolved = MeeshyConfig.resolveMediaURL(raw) else {
            throw MediaSaveError.sourceUnavailable
        }
        switch request.kind {
        case .image:
            return try await materialize(from: CacheCoordinator.shared.images, key: resolved.absoluteString, ext: resolved.pathExtension, through: .image)
        case .video:
            return try await materialize(from: CacheCoordinator.shared.video, key: resolved.absoluteString, ext: resolved.pathExtension, through: .video)
        case .audio:
            return try await materialize(from: CacheCoordinator.shared.audio, key: resolved.absoluteString, ext: resolved.pathExtension, through: .audio)
        default:
            let (tempURL, _) = try await URLSession.shared.download(from: resolved)
            let suffix = resolved.pathExtension.isEmpty ? "" : ".\(resolved.pathExtension)"
            let destination = FileManager.default.temporaryDirectory
                .appendingPathComponent("\(Self.ownedTemporaryPrefix)\(UUID().uuidString)\(suffix)")
            try FileManager.default.moveItem(at: tempURL, to: destination)
            return destination
        }
    }

    /// **Le disque d'abord, le réseau seulement s'il n'y a rien** (#6810).
    ///
    /// L'ordre comptait, et il était inversé : `data(for:)` était inconditionnel
    /// et `localFileURL` venait après lui. L'ordre des `return` donnait le
    /// change — ce doc-comment affirmait même que « le fichier disque du store
    /// est préféré » — mais l'ordre des EFFETS disait l'inverse, et le payait
    /// deux fois : une relecture intégrale en RAM sur un cache valide (des
    /// pièces de l'ordre de 275 Mo pour une vidéo, cf. `CachePolicy`), et un
    /// vrai retéléchargement sur une entrée périmée dont le fichier était
    /// pourtant toujours là — `load` rend `.expired` sans rien supprimer.
    ///
    /// Le repli d'écriture temporaire reste en bas : il couvre le cas où le
    /// store a les octets sans les avoir encore posés sur le disque.
    ///
    /// **Interne, et non privée, pour être INTERROGEABLE** : les quatre suites
    /// qui traversent le chemin « Créer avec ce média » remplacent toutes ce
    /// resolver par un double, de sorte que le resolver de production n'était
    /// éprouvé nulle part.
    ///
    /// **`through` — le téléchargement d'un média absent passe par le registre**
    /// (#25139) : la tuile qui le montre porte alors son anneau, au lieu d'un
    /// indicateur global muet. Sans `through`, le store télécharge seul (témoins).
    func materialize(
        from store: DiskCacheStore,
        key: String,
        ext: String,
        through kind: AttachmentDownloadCenter.CacheStoreKind? = nil
    ) async throws -> URL {
        // `cachedFileURL` est `nonisolated` et ne coûte qu'un `stat`. Il rend le
        // fichier dès qu'il EXISTE, sans consulter sa fraîcheur — et c'est la
        // bonne question ici : réutiliser un média qu'on vient de regarder ne
        // doit dépendre d'aucun TTL. Il compte de surcroît l'ACCÈS pour le LRU,
        // ce qui est juste — rouvrir un média EST un usage, et l'oublier ferait
        // vieillir précisément ce qui sert le plus.
        if let dejaSurLeDisque = store.cachedFileURL(for: key) {
            return dejaSurLeDisque
        }
        // Vrai défaut de cache : c'est ici, et ici seulement, que le réseau a sa
        // place.
        if let kind {
            try await download(key: key, kind: kind)
            if let onDisk = store.cachedFileURL(for: key) { return onDisk }
        }
        let data = try await store.data(for: key)
        if let onDisk = await store.localFileURL(for: key) {
            return onDisk
        }
        let suffix = ext.isEmpty ? "" : ".\(ext)"
        let destination = FileManager.default.temporaryDirectory
            .appendingPathComponent("\(Self.ownedTemporaryPrefix)\(UUID().uuidString)\(suffix)")
        try data.write(to: destination)
        return destination
    }
}

extension AttachmentMediaSaveResolver {
    /// Rapatrie `key` par le registre des téléchargements et attend sa fin.
    /// Un téléchargement déjà en vol (auto-DL, tap) est rejoint, jamais doublé.
    func download(key: String, kind: AttachmentDownloadCenter.CacheStoreKind) async throws {
        let finished = await AttachmentDownloadCenter.shared.downloadAndWait(urlString: key, cacheStore: kind)
        guard PieceDownloadLaw.saveMayProceed(afterDownloadEnded: finished) else {
            throw MediaSaveError.sourceUnavailable
        }
    }
}

/// Report production : action `downloaded`, remontée par le même entonnoir que
/// tous les autres rapports de consommation (`AttachmentStatusReporter`). Le
/// rapport est rendu durable par l'outbox — un enregistrement effectué hors
/// réseau remonte au retour de la connexion. Un échec ne dégrade jamais un
/// enregistrement réussi.
struct AttachmentStatusDownloadReporter: MediaSaveDownloadReporting {
    func reportDownloaded(attachmentId: String) async {
        let body = AttachmentStatusBody(action: "downloaded", playPositionMs: 0, durationMs: 0, complete: true)
        await AttachmentStatusReporter.reportAwaiting(attachmentId: attachmentId, body: body)
    }
}

/// Adapte l'API `Bool` de `PhotoLibraryManager` (SDK) au contrat throwing du
/// coordinateur — un `false` (permission refusée / échec d'écriture) devient
/// une erreur typée surfacée à l'utilisateur.
struct PhotoLibraryManagerAdapter: PhotoLibrarySaving {
    func saveImage(_ data: Data) async throws {
        guard await PhotoLibraryManager.shared.saveImage(data) else {
            throw MediaSaveError.photoLibraryDenied
        }
    }

    func saveVideo(at url: URL) async throws {
        guard await PhotoLibraryManager.shared.saveVideo(at: url) else {
            throw MediaSaveError.photoLibraryDenied
        }
    }

    func saveImageFile(at url: URL, moveFile: Bool) async throws {
        guard await PhotoLibraryManager.shared.saveImageFile(at: url, moveFile: moveFile) else {
            throw MediaSaveError.photoLibraryDenied
        }
    }

    func saveVideo(at url: URL, moveFile: Bool) async throws {
        guard await PhotoLibraryManager.shared.saveVideo(at: url, moveFile: moveFile) else {
            throw MediaSaveError.photoLibraryDenied
        }
    }

    func albumContains(_ signature: PhotoLibraryMediaSignature, alias: String?) async -> Bool {
        await PhotoLibraryManager.shared.contains(signature, alias: alias)
    }

    func addToAlbum(_ file: URL, kind: AttachmentKind, moveFile: Bool,
                    signature: PhotoLibraryMediaSignature?, alias: String?) async throws -> PhotoLibrarySaveOutcome {
        let outcome = kind == .image
            ? await PhotoLibraryManager.shared.addImageFile(at: file, moveFile: moveFile, signature: signature, alias: alias)
            : await PhotoLibraryManager.shared.addVideo(at: file, moveFile: moveFile, signature: signature, alias: alias)
        guard outcome.isInAlbum else { throw MediaSaveError.photoLibraryDenied }
        return outcome
    }
}
