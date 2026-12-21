import Foundation
import MeeshySDK

// MARK: - La loi d'état de transfert d'UNE pièce (#25138)
//
// Une pièce (photo, vidéo, vocal, document) dit SUR ELLE-MÊME où en est son
// transfert, à l'envoi comme au téléchargement. Deux registres savent chacun une
// moitié : `MessageUploadProgressStore` (ce qui monte, par bulle et par pièce) et
// `AttachmentDownloadCenter` (ce qui descend, par clé de cache). Cette loi est le
// SEUL endroit qui les lit ensemble ; `PieceTransferBadge` ne dessine que son verdict.

/// Des octets faits sur un total — la mesure commune aux deux sens.
nonisolated struct TransferBytes: Equatable, Sendable {
    /// Le pas sous lequel « 4,1 Mo / 8,2 Mo » ne change pas à l'écran.
    static let readingStep: Int64 = 100_000

    let done: Int64
    let total: Int64

    var fraction: Double {
        guard total > 0 else { return 0 }
        return min(max(Double(done) / Double(total), 0), 1)
    }

    var percent: Int { MessageUploadProgress.percent(of: fraction) }

    /// Vrai si l'anneau ou son libellé d'octets se liraient autrement : la vue ne
    /// se redessine qu'à ce pas, jamais à chaque écho du réseau.
    func readsDifferently(from other: TransferBytes?) -> Bool {
        guard let other else { return true }
        return total != other.total
            || percent != other.percent
            || done / Self.readingStep != other.done / Self.readingStep
    }
}

/// Ce que le registre d'envoi sait d'une pièce dont la bulle monte.
nonisolated struct PieceUploadFacts: Equatable, Sendable {
    /// Les octets de CETTE pièce ; `nil` tant que le transport ne l'a pas nommée.
    let piece: TransferBytes?
    /// L'agrégat de sa bulle — le repli d'une pièce que le transport ne nomme pas.
    let message: TransferBytes?
    /// L'envoi a un chemin d'annulation (l'envoi en direct ; pas la reprise de la file durable).
    let isCancellable: Bool
}

nonisolated enum PieceTransferState: Equatable, Sendable {
    /// Rien ne bouge : la pièce est là, ou attend un geste.
    case idle
    /// La bulle est partie mais aucun octet de cette pièce n'est encore monté
    /// (file d'attente, empreinte, transcription, ouverture de session).
    case preparing
    case uploading(TransferBytes)
    case downloading(TransferBytes)
    /// L'envoi a échoué ou a été annulé : la rangée porte « réessayer ».
    case failed

    var bytes: TransferBytes? {
        switch self {
        case .uploading(let bytes), .downloading(let bytes): return bytes
        case .idle, .preparing, .failed: return nil
        }
    }

    var isInFlight: Bool {
        switch self {
        case .preparing, .uploading, .downloading: return true
        case .idle, .failed: return false
        }
    }
}

nonisolated enum PieceTransferLaw {

    /// L'état d'une pièce, dérivé des deux registres.
    ///
    /// - `isLocalFile` : la pièce pointe encore un `file://` — elle est à NOUS et
    ///   n'a pas été réconciliée. Seule une telle pièce peut monter ou avoir échoué
    ///   à monter ; seule une pièce servie peut descendre.
    /// - `sendFailed` : l'accusé de sa bulle est `.failed`.
    /// - `upload` : ce que le registre d'envoi tient pour sa bulle, `nil` si elle
    ///   ne monte pas (en file hors ligne, c'est l'accusé qui le dit).
    /// - `download` : le téléchargement en cours de sa clé, `nil` sinon.
    static func state(
        isLocalFile: Bool,
        sendFailed: Bool,
        upload: PieceUploadFacts?,
        download: TransferBytes?
    ) -> PieceTransferState {
        guard isLocalFile else {
            return download.map(PieceTransferState.downloading) ?? .idle
        }
        if sendFailed { return .failed }
        guard let upload else { return .idle }
        guard let bytes = upload.piece ?? upload.message, bytes.done > 0 else { return .preparing }
        return .uploading(bytes)
    }

    /// Toucher l'anneau annule : toujours un téléchargement, un envoi seulement
    /// si son chemin d'annulation existe.
    static func isCancellable(_ state: PieceTransferState, upload: PieceUploadFacts?) -> Bool {
        switch state {
        case .downloading: return true
        case .preparing, .uploading: return upload?.isCancellable == true
        case .idle, .failed: return false
        }
    }

    static func isLocalFile(_ attachment: MeeshyMessageAttachment) -> Bool {
        attachment.fileUrl.hasPrefix("file://")
    }

    /// La clé d'une pièce dans le registre d'envoi : l'adresse de son fichier
    /// local, la seule chose que l'envoi en direct ET la reprise de la file durable
    /// connaissent toutes deux (la file ne garde aucun identifiant de pièce).
    static func uploadKey(of attachment: MeeshyMessageAttachment) -> String {
        attachment.fileUrl
    }

    static func uploadKey(ofFile url: URL) -> String {
        url.absoluteString
    }
}

nonisolated enum PieceTransferCopy {
    /// Le motif d'une bulle dont l'auteur a annulé l'envoi : « non envoyé », réessai possible.
    static var sendCancelled: String {
        String(localized: "piece.transfer.send.cancelled", defaultValue: "Envoi annulé", bundle: .main)
    }

    static var cancelSend: String {
        String(localized: "piece.transfer.send.cancel", defaultValue: "Annuler l'envoi", bundle: .main)
    }

    static var cancelDownload: String {
        String(localized: "a11y.media.download.cancel", defaultValue: "Annuler le téléchargement", bundle: .main)
    }

    static var preparing: String {
        String(localized: "piece.transfer.send.preparing", defaultValue: "Préparation de l'envoi", bundle: .main)
    }

    static var sending: String {
        String(localized: "bubble.delivery.sending", defaultValue: "Envoi en cours", bundle: .main)
    }

    static var downloading: String {
        String(localized: "piece.transfer.download.inFlight", defaultValue: "Téléchargement en cours", bundle: .main)
    }

    static var failed: String {
        String(localized: "bubble.delivery.failed", defaultValue: "Échec de l'envoi", bundle: .main)
    }

    /// « 4,1 Mo / 8,2 Mo » — les deux chiffres sur la même échelle que le badge de téléchargement.
    static func bytes(_ bytes: TransferBytes, locale: Locale = .current) -> String {
        "\(MediaFormat.bytes(bytes.done, locale: locale))/\(MediaFormat.bytes(bytes.total, locale: locale))"
    }

    static func accessibilityLabel(_ state: PieceTransferState, cancellable: Bool) -> String {
        switch state {
        case .idle: return ""
        case .preparing: return cancellable ? cancelSend : preparing
        case .uploading: return cancellable ? cancelSend : sending
        case .downloading: return cancellable ? cancelDownload : downloading
        case .failed: return failed
        }
    }

    static func accessibilityValue(_ state: PieceTransferState, locale: Locale = .current) -> String {
        guard let bytes = state.bytes else { return state == .preparing ? preparing : "" }
        return "\(MessageUploadProgress.accessibilityValue(percent: bytes.percent, locale: locale)), \(Self.bytes(bytes, locale: locale))"
    }
}
