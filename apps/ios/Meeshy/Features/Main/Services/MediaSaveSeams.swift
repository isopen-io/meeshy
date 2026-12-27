import Foundation
import MeeshySDK
import MeeshyUI

// MARK: - Seams (protocols for tests)

/// Résout (télécharge si nécessaire) le fichier LOCAL d'un média à
/// enregistrer. La production cascade cache typé → réseau (orchestration
/// produit → app-side, cf. SDK purity).
protocol MediaSaveSourceResolving: Sendable {
    func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL
}

/// Écriture dans la photothèque — seam de test au-dessus de
/// `PhotoLibraryManager` (SDK).
protocol PhotoLibrarySaving: Sendable {
    func saveImage(_ data: Data) async throws
    func saveVideo(at url: URL) async throws
    /// Écriture PAR FICHIER (#9685) : Photos lit le fichier lui-même, rien n'est
    /// chargé ni décodé en mémoire. `moveFile` seulement pour un temporaire possédé.
    func saveImageFile(at url: URL, moveFile: Bool) async throws
    func saveVideo(at url: URL, moveFile: Bool) async throws
    /// L'album Meeshy contient-il déjà ce média (#10370) ? Sans rien écrire.
    func albumContains(_ signature: PhotoLibraryMediaSignature, alias: String?) async -> Bool
    /// Écriture dédoublonnée (#10370) : `signature` est l'empreinte de la SOURCE
    /// (avant marquage), `alias` l'identifiant de la pièce jointe.
    func addToAlbum(_ file: URL, kind: AttachmentKind, moveFile: Bool,
                    signature: PhotoLibraryMediaSignature?, alias: String?) async throws -> PhotoLibrarySaveOutcome
}

extension PhotoLibrarySaving {
    func albumContains(_ signature: PhotoLibraryMediaSignature, alias: String?) async -> Bool { false }

    func addToAlbum(_ file: URL, kind: AttachmentKind, moveFile: Bool,
                    signature: PhotoLibraryMediaSignature?, alias: String?) async throws -> PhotoLibrarySaveOutcome {
        if kind == .image {
            try await saveImageFile(at: file, moveFile: moveFile)
        } else {
            try await saveVideo(at: file, moveFile: moveFile)
        }
        return .saved
    }

    func saveImageFile(at url: URL, moveFile: Bool) async throws {
        try await saveImage(Data(contentsOf: url))
    }

    func saveVideo(at url: URL, moveFile: Bool) async throws {
        try await saveVideo(at: url)
    }
}

/// Report best-effort de la consommation « downloaded » (panneau « Qui a
/// vu ») — parité P7-9 avec les chemins historiques ImageViewer/DocumentViewer.
protocol MediaSaveDownloadReporting: Sendable {
    func reportDownloaded(attachmentId: String) async
}

enum MediaSaveError: LocalizedError, Equatable {
    case sourceUnavailable
    case photoLibraryDenied
    case destinationUnsupported

    var errorDescription: String? {
        switch self {
        case .sourceUnavailable:
            return NSLocalizedString("media.save.error.source", value: "Fichier introuvable", comment: "")
        case .photoLibraryDenied:
            return NSLocalizedString("media.save.error.photos", value: "Accès Photos refusé", comment: "")
        case .destinationUnsupported:
            return NSLocalizedString("media.save.error.unsupported", value: "Destination non disponible pour ce fichier", comment: "")
        }
    }
}
