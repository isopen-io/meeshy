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
    /// Ne sert jamais ce qu'un message ou une pièce protège (supprimé, éphémère, vue unique, flouté, chiffré de bout en
    /// bout), ni un visuel, une carte de contact ou un vocal enregistré. Au plus `limit × 4` lignes sont relues.
    public static func read(in persistence: MessagePersistenceActor, limit: Int = 60) throws -> [ShareableFileAttachment] {
        guard limit > 0 else { return [] }
        let rows = try persistence.reader.read { db in
            try MessageRecord
                .filter(Column("attachmentsJson") != nil)
                .filter(Column("deletedAt") == nil)
                .filter(Column("serverId") != nil)
                .filter(Column("isEncrypted") == false)
                .order(Column("createdAt").desc)
                .limit(limit * 4)
                .fetchAll(db)
        }
        var seenUrls = Set<String>()
        var seenFiles = Set<String>()
        let files = rows.flatMap(\.shareableFiles).filter { file in
            let sameFile = "\(file.name.lowercased())|\(file.fileSize)"
            return seenUrls.insert(file.fileUrl).inserted && seenFiles.insert(sameFile).inserted
        }
        return Array(files.prefix(limit))
    }
}

extension MessageRecord {
    /// Les fichiers que la ligne peut proposer, vide quand elle protège son contenu.
    nonisolated var shareableFiles: [ShareableFileAttachment] {
        guard deletedAt == nil, !isEncrypted, encryptionMode != E2EEWire.mode,
              let serverId, !serverId.isEmpty,
              MessageEffectFlags(rawValue: effectFlags).isDisjoint(with: .lifecycleMask),
              maxViewOnceCount == nil, viewOnceOpenedAt == nil,
              expiresAt == nil, ephemeralDuration == nil,
              let attachmentsJson,
              let pieces = JSONDecoder().decodeOrLog([MeeshyMessageAttachment].self, from: attachmentsJson,
                                                     field: "attachmentsJson", id: localId) else { return [] }
        return pieces.compactMap { piece in
            let kind = ConversationMediaKind.ofAttachment(mimeType: piece.mimeType)
            guard kind == .audio || kind == .document, piece.isShareableFile, !piece.fileUrl.isEmpty else { return nil }
            let name = piece.originalName.isEmpty ? piece.fileName : piece.originalName
            return ShareableFileAttachment(attachmentId: piece.id, conversationId: conversationId, senderId: senderId,
                                           senderName: senderName, name: name, mimeType: piece.mimeType,
                                           fileUrl: piece.fileUrl, fileSize: piece.fileSize, kind: kind,
                                           passedAt: sentAt ?? createdAt)
        }
    }
}

private extension MeeshyMessageAttachment {
    /// Une pièce qui ne se protège pas elle-même et n'est pas un enregistrement de la voix.
    var isShareableFile: Bool {
        guard !isViewOnce, !isBlurred, !isEncrypted, voicemailCallId == nil else { return false }
        switch audioKind {
        case .voice, .talkie, .voicemail: return false
        case .file, nil: return MessageEffectFlags(rawValue: effectFlags ?? 0).isDisjoint(with: .lifecycleMask)
        }
    }
}
