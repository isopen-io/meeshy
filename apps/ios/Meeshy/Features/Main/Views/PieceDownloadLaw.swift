import Foundation
import MeeshySDK
import MeeshyUI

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

    /// Ce que la fiche d'un document montre avant lui (#26860) : l'avancée de sa copie, ou son
    /// arrêt ; `nil` : le document lui-même. Un téléchargement pas encore demandé n'est pas un arrêt.
    static func documentArrival(
        readsFromDevice: Bool,
        isOnDevice: Bool,
        hasAsked: Bool,
        isDownloading: Bool,
        bytes: TransferBytes,
        locale: Locale = .current
    ) -> DocumentArrival? {
        guard readsFromDevice, !isOnDevice else { return nil }
        guard isDownloading || !hasAsked else { return .interrupted }
        guard bytes.total > 0 else { return .arriving(fraction: nil, detail: nil) }
        return .arriving(fraction: bytes.fraction, detail: PieceTransferCopy.bytes(bytes, locale: locale))
    }
}

/// Le cache des documents, reçus ou envoyés : un fichier téléchargé n'est téléchargé qu'une fois.
nonisolated enum DocumentDownloadStore {
    static func store() async -> DiskCacheStore { await CacheCoordinator.shared.documents }
}
