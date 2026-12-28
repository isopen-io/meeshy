import Foundation
import MeeshySDK

/// **Ce que la bulle montre d'une pièce jointe chiffrée de bout en bout**
/// (#10789). Le serveur ne sert que des blobs opaques (`application/octet-
/// stream`, sans nom ni durée) : ce que la bulle rend vient du POINTEUR
/// déchiffré sur cet appareil — type réel, nom, taille exacte, dimensions,
/// durée, ThumbHash — et désigne le clair là où `EndToEndAttachmentVault` le
/// range (`file://`, dossier protégé). Les lecteurs (image, vidéo, audio,
/// document) lisent ce fichier directement ; tant qu'il n'est pas là, le
/// ThumbHash tient la place, sans indicateur d'attente.
///
/// La clé et le condensat ne passent JAMAIS sur la pièce affichée : ils restent
/// dans `e2ee.sqlite`, avec le pointeur. Une pièce d'un format que cet appareil
/// ne sait pas lire (`scheme` inconnu) est montrée comme un fichier, sans adresse.
///
/// Sa protection est l'union du pointeur et de la ligne servie (#26446).
nonisolated enum EndToEndAttachmentOverlay {

    static func attachments(
        for pointers: [E2EEAttachmentPointer],
        messageId: String,
        uploadedBy: String,
        createdAt: Date,
        served: [MeeshyMessageAttachment],
        paths: EndToEndMediaPaths
    ) -> [MeeshyMessageAttachment] {
        let rows = Dictionary(served.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return pointers.map { pointer in
            let row = rows[pointer.id]
            guard pointer.isReadable, pointer.blobIds.allSatisfy({ rows[$0] != nil }) else {
                return MeeshyMessageAttachment(
                    id: pointer.id, messageId: messageId, mimeType: "application/octet-stream",
                    uploadedBy: uploadedBy, createdAt: createdAt, isEncrypted: true, encryptionMode: E2EEWire.mode
                ).protected(bySealed: pointer.protection, served: row)
            }
            let file = paths.file(for: pointer).absoluteString
            let name = pointer.fileName ?? ""
            return MeeshyMessageAttachment(
                id: pointer.id, messageId: messageId,
                fileName: name, originalName: name,
                mimeType: pointer.contentType, fileSize: pointer.size,
                fileUrl: file,
                width: pointer.width, height: pointer.height,
                thumbnailUrl: paths.thumbnail(of: pointer)?.absoluteString ?? (pointer.kind == .image ? file : nil),
                thumbHash: pointer.thumbHash,
                duration: pointer.durationMs,
                uploadedBy: uploadedBy, createdAt: createdAt,
                isEncrypted: true, encryptionMode: E2EEWire.mode,
                transcription: pointer.transcript.map { transcript in
                    MeeshyMessageAttachment.EmbeddedTranscription(
                        text: transcript.text, language: transcript.language ?? "", durationMs: pointer.durationMs
                    )
                }
            ).protected(bySealed: pointer.protection, served: row)
        }
    }

    /// Ce que la ligne SERVIE autorise à faire venir sur l'appareil : rien d'une
    /// vue unique consommée ou d'un éphémère échu, et seulement les pointeurs
    /// lisibles dont TOUS les blobs (la pièce et son affiche) sont rattachés à
    /// cette ligne — la même règle que la bulle.
    static func materializable(_ pointers: [E2EEAttachmentPointer], for row: MeeshyMessage, now: Date = Date()) -> [E2EEAttachmentPointer] {
        guard !isSpent(row, now: now) else { return [] }
        let served = Set(row.attachments.map(\.id))
        return pointers.filter { $0.isReadable && Set($0.blobIds).isSubset(of: served) }
    }

    /// Mes pièces POSÉES, pas encore scellées (#10789) : la ligne
    /// n'est pas acquittée et désigne encore mes fichiers locaux. Le serveur ne
    /// peut pas fabriquer une telle ligne : une ligne servie est acquittée.
    static func awaitsSealing(_ message: MeeshyMessage) -> Bool {
        guard message.isMe, !message.attachments.isEmpty else { return false }
        switch message.deliveryStatus {
        case .sending, .invisible, .clock, .slow, .failed: break
        case .sent, .delivered, .read: return false
        }
        return message.attachments.allSatisfy { $0.encryptionMode != E2EEWire.mode && $0.fileUrl.hasPrefix("file:") }
    }

    /// Ce que ma ligne porte une fois ses pièces scellées : ses blobs, opaques,
    /// sous les identifiants des pointeurs que le coffre garde. La bulle lit
    /// alors le coffre, sans attendre ni l'accusé ni l'écho.
    static func rowPieces(for pointers: [E2EEAttachmentPointer], messageId: String, uploadedBy: String, createdAt: Date) -> [MeeshyMessageAttachment] {
        pointers.flatMap(\.blobIds).map { blobId in
            MeeshyMessageAttachment(
                id: blobId, messageId: messageId, mimeType: "application/octet-stream",
                uploadedBy: uploadedBy, createdAt: createdAt, isEncrypted: true, encryptionMode: E2EEWire.mode
            )
        }
    }

    /// Une vue unique déjà ouverte, un éphémère échu : ses pièces ne se remontrent pas.
    static func isSpent(_ message: MeeshyMessage, now: Date = Date()) -> Bool {
        message.viewOnceOpenedAt != nil || message.expiresAt.map { $0 <= now } == true
    }

    /// Le type du message, lu sur ses pièces : le serveur, qui ne voit que des
    /// blobs, le sert toujours en « fichier ».
    static func messageType(of pointers: [E2EEAttachmentPointer]) -> MeeshyMessage.MessageType {
        messageType(ofKinds: pointers.map(\.kind))
    }

    static func messageType(ofLocal pieces: [MeeshyMessageAttachment]) -> MeeshyMessage.MessageType {
        messageType(ofKinds: pieces.map(EndToEndPieceSource.kind))
    }

    private static func messageType(ofKinds all: [E2EEAttachmentPointer.Kind]) -> MeeshyMessage.MessageType {
        let kinds = Set(all)
        guard kinds.count == 1, let kind = kinds.first else { return .file }
        switch kind {
        case .image: return .image
        case .video: return .video
        case .audio: return .audio
        case .file: return .file
        }
    }

    /// Ce qu'une pièce chiffrée de bout en bout laisse dans la base des messages
    /// de l'app, qui n'est pas scellée (#12952) : sa forme OPAQUE, celle que le
    /// serveur sert — ni nom, ni type, ni taille exacte, ni durée, ni adresse du
    /// clair. Ses réactions, publiques sur le serveur, restent. Les écritures de
    /// `attachmentsJson` que le fil fait APRÈS l'adoption (réactions, retrait
    /// d'une pièce, écho) passent par ici ; la base elle-même le refait pour toute
    /// ligne chiffrée (`EndToEndDiskPlaintextLaw.sealedAttachments`).
    static func sealedForStorage(_ attachments: [MeeshyMessageAttachment]) -> [MeeshyMessageAttachment] {
        attachments.map(EndToEndDiskPlaintextLaw.opaque)
    }
}
