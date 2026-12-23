import UIKit
import MeeshySDK

struct AttachmentSendIntent {
    let plan: [MultiAttachmentSendPlanner.PlannedMessage]
    let route: OutgoingReplyRoute
    let relation: MessageRelation
    let protection: MessageProtectionIntent
    let language: String
    let place: SharedPlace?
    let mediaFiles: [String: URL]
    var textOrigin: ContentOrigin? = nil
}

struct AttachmentSendBatch {
    let plan: [MultiAttachmentSendPlanner.PlannedMessage]
    let mediaGroupSends: [OutgoingMediaGroup]
    let mediaFiles: [String: URL]
    let thumbnails: [String: UIImage]
    let textGroup: MultiAttachmentSendPlanner.PlannedMessage?
    let textTempId: String?
    let place: SharedPlace?
    let relation: MessageRelation
    let replyToId: String?
    let protection: MessageProtectionIntent
    let language: String
    let currentUserId: String
    let guestAllowedKinds: [GuestAttachmentKind]?
    var textOrigin: ContentOrigin? = nil
    /// Les fichiers du plateau dont un envoi chiffré a pris une copie protégée.
    var originals: [URL] = []

    /// Ce qu'un envoi chiffré efface : les originaux du plateau, et les fichiers
    /// (pièces, affiches) des seuls groupes PARTIS.
    func sealedCleanupURLs(sent: Set<String>) -> [URL] {
        let gone = mediaGroupSends.filter { sent.contains($0.tempId) }
        let files = gone.flatMap(\.group.attachments).compactMap { mediaFiles[$0.id] }
        let posters = gone.flatMap(\.locals).compactMap { $0.thumbnailUrl.flatMap { URL(string: $0) } }.filter(\.isFileURL)
        let kept = Set(mediaFiles.values).subtracting(files)
        return Array(Set(files + posters + originals).subtracting(kept))
    }

    /// La bulle texte est posée dès le tap : le texte seul, ou un lieu sans groupe texte.
    static func textTempId(
        textGroup: MultiAttachmentSendPlanner.PlannedMessage?,
        place: SharedPlace?,
        generate: () -> String
    ) -> String? {
        let hasText = !(textGroup?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        guard hasText || (textGroup == nil && place != nil) else { return nil }
        return generate()
    }

    func cleanupURLs() -> (audio: [URL], visual: [URL]) {
        (urls(of: .audio), urls(of: .visual))
    }

    private func urls(of kind: MultiAttachmentSendPlanner.Kind) -> [URL] {
        plan.filter { $0.kind == kind }.flatMap(\.attachments).compactMap { mediaFiles[$0.id] }
    }
}

/// Les fichiers d'un lot qui part. Ceux d'un envoi chiffré de bout en bout
/// attendent dans le dossier protégé des pièces, jamais sous `tmp` (#10789) ;
/// leurs originaux s'effacent une fois le lot parti.
struct StagedMediaFiles {
    let files: [String: URL]
    let originals: [URL]
    let pending: EndToEndPendingPieces?

    @MainActor
    init(_ files: [String: URL], in thread: ConversationViewModel) {
        let pending = thread.endToEndSealsPieces ? thread.startupDependencies.endToEndClear.pendingPieces : nil
        self.pending = pending
        self.files = pending?.hold(files) ?? files
        originals = pending == nil ? [] : Array(files.values)
    }
}
