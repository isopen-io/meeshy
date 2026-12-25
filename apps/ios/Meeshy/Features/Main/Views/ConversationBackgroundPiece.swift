import Foundation
import MeeshySDK
import MeeshyUI

// MARK: - La pièce d'un fond : son adresse, sa copie, ce qui s'en peint (#26356)
//
// L'adresse d'une pièce est signée pour ce lecteur, et elle ÉCHOIT. La copie de l'appareil se peint donc tout de suite ;
// la fiche de la pièce se relit une fois par ouverture, et rend une adresse fraîche ou un refus.

nonisolated struct ConversationBackgroundPiece: Equatable, Sendable {
    let photo: ConversationBackgroundPhoto
    let byteSize: Int?
    /// Aucun message ne la porte : elle a été déposée pour être un fond.
    let isDeposited: Bool
}

nonisolated enum ConversationBackgroundPieceAnswer: Equatable, Sendable {
    case fresh(ConversationBackgroundPiece)
    /// Disparue, refusée à ce lecteur, ou chiffrée sans clé sur l'appareil.
    case gone
    case unavailable
}

/// La fiche rendue par `GET /attachments/:id/metadata`.
nonisolated struct ConversationBackgroundPieceCard: Decodable, Sendable {
    nonisolated struct Attachment: Decodable, Sendable {
        let messageId: String?
        let fileUrl: String?
        let thumbnailUrl: String?
        let thumbHash: String?
        let fileSize: Int?
        let isEncrypted: Bool?
    }

    let attachment: Attachment

    /// `nil` : rien à peindre, la pièce est chiffrée ou n'a pas d'adresse.
    var piece: ConversationBackgroundPiece? {
        guard attachment.isEncrypted != true, let fileUrl = attachment.fileUrl, !fileUrl.isEmpty else { return nil }
        return ConversationBackgroundPiece(
            photo: ConversationBackgroundPhoto(thumbnailUrl: attachment.thumbnailUrl, fullUrl: fileUrl, thumbHash: attachment.thumbHash),
            byteSize: attachment.fileSize,
            isDeposited: (attachment.messageId ?? "").isEmpty
        )
    }
}

nonisolated extension ConversationBackgroundPhoto {
    var hasAddress: Bool { !fullUrl.isEmpty }

    /// L'adresse signée change, le fichier reste : le cache média le reconnaît sous chacune.
    static func isOnDevice(_ address: String) -> Bool {
        guard let url = MeeshyConfig.resolveMediaURL(address) else { return false }
        return LocalImagePresence.isOnDevice(resolvedURL: url.absoluteString)
    }

    /// D'une vidéo, seule la vignette se peint : une image ne se lit pas dans son fichier.
    func picture(isVideo: Bool) -> ConversationBackgroundPhoto {
        isVideo ? ConversationBackgroundPhoto(thumbnailUrl: nil, fullUrl: thumbnailUrl ?? "", thumbHash: thumbHash) : self
    }

    /// Ce qui se peint sans attendre la fiche : une copie de l'appareil, même si son adresse a échu ; sinon l'adresse
    /// d'une pièce du fil tant qu'elle vaut ; sinon l'empreinte seule. Une adresse RETENUE dont la copie n'est plus là
    /// attend la fiche, qui dira s'il faut en garder une.
    static func firstPaint(known: ConversationBackgroundPhoto?, remembered: ConversationBackgroundPhoto?,
                           now: Date, isOnDevice: (String) -> Bool) -> ConversationBackgroundPhoto? {
        let addressed = [known, remembered].compactMap { $0 }.filter(\.hasAddress)
        if let kept = addressed.first(where: { isOnDevice($0.fullUrl) }) { return kept }
        if let known, known.hasAddress, !ComposerFileAddress.isExpired(known.fullUrl, now: now) { return known }
        guard let thumbHash = known?.thumbHash ?? remembered?.thumbHash else { return nil }
        return ConversationBackgroundPhoto(thumbnailUrl: nil, fullUrl: "", thumbHash: thumbHash)
    }
}

/// L'image d'un fond à l'écran : ce qui se voit ne change pas, ce qui manque prend l'adresse que la fiche vient de rendre.
nonisolated struct ConversationBackgroundPicture: Equatable, Sendable {
    private(set) var photo: ConversationBackgroundPhoto?
    /// Avance quand l'image se redemande : la même adresse, resservie dans l'heure, se recharge.
    private(set) var attempt = 0
    private var isVerified = false
    private var hasFailed = false
    private var hasRetried = false

    private var isMissing: Bool { hasFailed || photo?.hasAddress != true }

    /// Rend `true` quand la fiche est à lire : une fois, puis seulement pour une image qui manque.
    mutating func open(_ first: ConversationBackgroundPhoto?) -> Bool {
        photo = photo ?? first
        hasRetried = false
        return !isVerified || isMissing
    }

    /// Rend `true` quand la fiche est à relire : une fois par ouverture, sinon un fichier qui ne vient jamais la
    /// redemanderait sans fin.
    mutating func failed() -> Bool {
        hasFailed = true
        defer { hasRetried = true }
        return !hasRetried
    }

    mutating func served(_ fresh: ConversationBackgroundPhoto) {
        isVerified = true
        guard isMissing else { return }
        photo = fresh
        hasFailed = false
        attempt += 1
    }

    mutating func unanswered(_ fallback: ConversationBackgroundPhoto) {
        guard photo?.hasAddress != true else { return }
        photo = fallback
    }
}

enum ConversationBackgroundPieces {
    /// Relit la fiche. Fraîche : son adresse est retenue, et l'appareil garde la copie d'un fichier DÉPOSÉ, que le serveur
    /// sert sans permettre au cache de le garder seul. Perdue : ses copies partent avec elle.
    static func refresh(_ attachmentId: String, isVideo: Bool,
                        probe: ConversationBackgroundPhotoProbe = .live,
                        memory: ConversationBackgroundPhotoMemory = ConversationBackgroundPhotoMemory()) async -> ConversationBackgroundPieceAnswer {
        let former = memory.photo(for: attachmentId)
        let answer = await probe.ask(attachmentId)
        switch answer {
        case .fresh(let piece):
            memory.remember(piece.photo, for: attachmentId)
            guard piece.isDeposited else { break }
            for copy in await copies(of: piece.photo, isVideo: isVideo) { await copy.store.keepCopy(of: copy.address) }
        case .gone:
            memory.forget(attachmentId)
            guard let former else { break }
            for copy in await copies(of: former, isVideo: isVideo) { await copy.store.invalidate(for: copy.address) }
        case .unavailable:
            break
        }
        return answer
    }

    private struct Copy {
        let store: DiskCacheStore
        let address: String
    }

    /// Le film d'une vidéo est rangé avec les vidéos, toute image avec les images.
    private static func copies(of photo: ConversationBackgroundPhoto, isVideo: Bool) async -> [Copy] {
        let images = await CacheCoordinator.shared.images
        let videos = await CacheCoordinator.shared.video
        return [(isVideo ? videos : images, photo.fullUrl), (images, photo.thumbnailUrl ?? "")].compactMap { store, address in
            guard !address.isEmpty, let url = MeeshyConfig.resolveMediaURL(address) else { return nil }
            return Copy(store: store, address: url.absoluteString)
        }
    }
}
