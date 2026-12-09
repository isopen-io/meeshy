import Foundation
import GRDB

/// Un fichier déjà passé par Meeshy (#22447) : un document ou un son envoyé ou reçu, tel que l'onglet Fichiers du
/// panneau d'ajout le propose. Les seules métadonnées de la pièce — les octets ne se téléchargent qu'au choix.
public struct ShareableFileAttachment: Sendable, Equatable, Identifiable {
    public let attachmentId: String
    public let conversationId: String
    public let senderId: String
    public let senderName: String?
    public let name: String
    public let mimeType: String
    public let fileUrl: String
    public let fileSize: Int
    public let kind: ConversationMediaKind
    public let passedAt: Date

    public var id: String { attachmentId }

    public init(attachmentId: String, conversationId: String, senderId: String, senderName: String?, name: String,
                mimeType: String, fileUrl: String, fileSize: Int, kind: ConversationMediaKind, passedAt: Date) {
        self.attachmentId = attachmentId
        self.conversationId = conversationId
        self.senderId = senderId
        self.senderName = senderName
        self.name = name
        self.mimeType = mimeType
        self.fileUrl = fileUrl
        self.fileSize = fileSize
        self.kind = kind
        self.passedAt = passedAt
    }
}

/// La lecture des fichiers déjà passés par Meeshy, à côté de l'acteur de persistance (dont elle ne lit que la base).
public enum ShareableFileAttachments {
    /// Les documents et les sons de nos conversations, les plus récents d'abord, un par fichier (même adresse, ou même
    /// nom et même taille), lus de la base locale.
    ///
    /// Ce qu'un message laisse re-joindre ailleurs n'est PAS jugé ici : `admits` est la loi de sortie de l'appelant,
    /// lue sur le message entier (ses pièces comprises). Le SDK n'écarte que ce qui n'est pas un fichier à proposer :
    /// un message supprimé ou jamais servi, un visuel, une carte de contact, un vocal enregistré.
    ///
    /// La requête ne relit que les messages qui portent au moins une pièce candidate (ni visuel, ni carte, ni voix),
    /// page après page jusqu'à `limit` fichiers ou la fin de la base : une rafale de photos ne cache jamais un
    /// document plus ancien.
    public static func read(in persistence: MessagePersistenceActor, limit: Int = 60, pageSize: Int = 120,
                            admits: (MeeshyMessage) -> Bool) throws -> [ShareableFileAttachment] {
        guard limit > 0, pageSize > 0 else { return [] }
        var files: [ShareableFileAttachment] = []
        var seenUrls = Set<String>()
        var seenFiles = Set<String>()
        var offset = 0
        while files.count < limit {
            let page = try persistence.reader.read { db in
                try MessageRecord
                    .filter(Column("deletedAt") == nil)
                    .filter(Column("serverId") != nil)
                    .filter(sql: candidatePieceSQL)
                    .order(Column("createdAt").desc, Column("localId").desc)
                    .limit(pageSize, offset: offset)
                    .fetchAll(db)
            }
            let fresh = page.flatMap { $0.shareableFiles(admits: admits) }.filter { file in
                let sameFile = "\(file.name.lowercased())|\(file.fileSize)"
                return seenUrls.insert(file.fileUrl).inserted && seenFiles.insert(sameFile).inserted
            }
            files.append(contentsOf: fresh)
            guard page.count == pageSize else { break }
            offset += pageSize
        }
        return Array(files.prefix(limit))
    }

    /// Le message porte une pièce qui pourrait être un fichier à proposer. Un JSON illisible ne casse pas la requête :
    /// `CASE` n'évalue `json_each` que sur un texte valide.
    static let candidatePieceSQL = """
        CASE WHEN json_valid(attachmentsJson) THEN EXISTS (
            SELECT 1 FROM json_each(attachmentsJson) AS piece
            WHERE lower(coalesce(json_extract(piece.value, '$.mimeType'), '')) NOT LIKE 'image/%'
              AND lower(coalesce(json_extract(piece.value, '$.mimeType'), '')) NOT LIKE 'video/%'
              AND lower(coalesce(json_extract(piece.value, '$.mimeType'), '')) NOT LIKE 'text/vcard%'
              AND lower(coalesce(json_extract(piece.value, '$.mimeType'), '')) NOT LIKE 'text/x-vcard%'
              AND (json_extract(piece.value, '$.audioKind') = 'file'
                   OR (json_extract(piece.value, '$.audioKind') IS NULL
                       AND lower(coalesce(json_extract(piece.value, '$.mimeType'), '')) NOT LIKE 'audio/%'))
        ) ELSE 0 END
        """
}

extension MessageRecord {
    /// Les fichiers que la ligne peut proposer : vide quand la loi de l'appelant refuse le message.
    nonisolated func shareableFiles(admits: (MeeshyMessage) -> Bool) -> [ShareableFileAttachment] {
        guard deletedAt == nil, let serverId, !serverId.isEmpty else { return [] }
        let message = toMessage(currentUserId: "")
        guard admits(message) else { return [] }
        return message.attachments.compactMap { piece in
            let kind = ConversationMediaKind.ofAttachment(mimeType: piece.mimeType)
            guard kind == .audio || kind == .document, !piece.isRecordedVoice, !piece.fileUrl.isEmpty else { return nil }
            let name = piece.originalName.isEmpty ? piece.fileName : piece.originalName
            return ShareableFileAttachment(attachmentId: piece.id, conversationId: conversationId, senderId: senderId,
                                           senderName: senderName, name: name, mimeType: piece.mimeType,
                                           fileUrl: piece.fileUrl, fileSize: piece.fileSize, kind: kind,
                                           passedAt: sentAt ?? createdAt)
        }
    }
}

private extension MeeshyMessageAttachment {
    /// Un enregistrement de la voix (vocal, talkie, messagerie d'appel) : un message, jamais un fichier à re-joindre.
    /// Un son n'est un FICHIER que déclaré tel (`audioKind == .file`) : sans déclaration, il se lit comme un vocal,
    /// la même lecture que le lecteur audio (`AudioKindPresentation.of`, `nil` ⇒ voix).
    var isRecordedVoice: Bool {
        guard voicemailCallId == nil else { return true }
        guard ConversationMediaKind.ofAttachment(mimeType: mimeType) == .audio else { return false }
        return audioKind != .file
    }
}
