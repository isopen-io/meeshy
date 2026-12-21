import Foundation
import MeeshySDK

// MARK: - La loi du téléchargement d'UNE pièce (#25139)
//
// `PieceTransferLaw` dit l'état ; cette loi dit ce que le téléchargement d'une
// pièce DÉCIDE : quelle adresse suivre, si le fil la démarre de lui-même, si un
// toucher la démarre, et quoi faire de la fin d'un téléchargement attendu.
// Toutes ses entrées sont des valeurs : aucune ne lit un registre.

nonisolated enum PieceDownloadLaw {

    static func bytes(downloaded: Int64, total: Int64, declaredSize: Int64) -> TransferBytes {
        TransferBytes(done: max(downloaded, 0), total: total > 0 ? total : max(declaredSize, 0))
    }

    /// L'adresse que le fil télécharge de lui-même quand la politique l'accorde :
    /// la forme que la case AFFICHE (la variante élue), sinon l'original. Une
    /// pièce locale ne se télécharge pas.
    static func automaticImageURL(policyAllows: Bool, fileUrl: String, displayedURL: String?) -> String? {
        guard policyAllows else { return nil }
        let url = displayedURL.flatMap { $0.isEmpty ? nil : $0 } ?? fileUrl
        guard !url.isEmpty, !url.hasPrefix("file://") else { return nil }
        return url
    }

    /// Toucher la carte d'un document le rapatrie, une seule fois.
    static func documentTapStartsDownload(
        fileUrl: String,
        isOnDevice: Bool,
        isCached: Bool,
        isDownloading: Bool
    ) -> Bool {
        guard !fileUrl.isEmpty, !fileUrl.hasPrefix("file://") else { return false }
        return !isOnDevice && !isCached && !isDownloading
    }

    /// Un enregistrement qui attendait un téléchargement n'a de fichier que si
    /// celui-ci a FINI : un échec ou une annulation ne se rattrapent pas par un second réseau.
    static func saveMayProceed(afterDownloadEnded finished: Bool?) -> Bool {
        finished ?? true
    }
}

/// Le cache des documents reçus : un fichier téléchargé n'est téléchargé qu'une fois.
nonisolated enum DocumentDownloadStore {
    static let store = DiskCacheStore(
        policy: CachePolicy(
            ttl: .months(6),
            staleTTL: nil,
            maxItemCount: nil,
            storageLocation: .disk(subdir: "Documents", maxBytes: 500_000_000)
        ),
        networkTransfer: .streamedToFile
    )
}
