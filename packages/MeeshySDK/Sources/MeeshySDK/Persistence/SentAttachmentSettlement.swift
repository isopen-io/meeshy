import Foundation
import GRDB

/// **À l'accusé, la ligne désigne la pièce téléversée** (#25945).
///
/// L'écho qui remplace d'ordinaire le fichier temporaire par l'adresse servie
/// peut manquer ; la ligne restait alors sur un `file://` que l'app finit par
/// supprimer. `uploaded` suit l'ordre des pièces de la ligne.
///
/// Ne touche que ce qui pointe encore un fichier local : un écho déjà passé a
/// raison. Ce que la bulle montre (vignette, dimensions, couleur) reste celui
/// de la ligne, pour que rien ne bouge à l'écran. Un message qui disparaît
/// attend son écho : l'appareil n'en garde aucune copie.
struct SentAttachmentSettlement: Sendable {
    typealias Pair = (previous: MeeshyMessageAttachment, served: MeeshyMessageAttachment)

    let localId: String
    let uploaded: [MeeshyMessageAttachment]

    /// Rend la conversation dont la ligne a changé, `nil` si rien n'a bougé.
    func apply(in dbWriter: any DatabaseWriter) async throws -> String? {
        guard let row = try await dbWriter.read({ try Self.row(localId, in: $0) }),
              let pairs = Self.pairs(local: row.pieces, uploaded: uploaded, messageFlags: row.flags) else { return nil }
        await SentMediaCopyCarry(pairs: pairs, messageFlags: row.flags).perform()
        let json = try JSONEncoder().encode(pairs.map { Self.settled($0.previous, as: $0.served) })
        return try await dbWriter.write { db -> String? in
            guard let current = try Self.row(localId, in: db),
                  current.pieces.map(\.fileUrl) == row.pieces.map(\.fileUrl) else { return nil }
            try db.execute(
                sql: "UPDATE messages SET attachmentsJson = ?, updatedAt = ?, changeVersion = changeVersion + 1 WHERE localId = ?",
                arguments: [json, Date(), localId]
            )
            return row.conversationId
        }
    }

    private struct Row: Sendable {
        let conversationId: String
        let flags: UInt32
        let pieces: [MeeshyMessageAttachment]
    }

    private static func row(_ localId: String, in db: Database) throws -> Row? {
        guard let record = try MessageRecord.filter(Column("localId") == localId).fetchOne(db),
              let json = record.attachmentsJson,
              let pieces = JSONDecoder().decodeOrLog(
                [MeeshyMessageAttachment].self, from: json, field: "attachmentsJson(sent)", id: localId) else { return nil }
        return Row(conversationId: record.conversationId, flags: record.effectFlags, pieces: pieces)
    }

    /// `nil` quand la ligne n'a rien à régler, ou quand les deux listes ne se
    /// correspondent pas une à une.
    static func pairs(
        local: [MeeshyMessageAttachment], uploaded: [MeeshyMessageAttachment], messageFlags: UInt32
    ) -> [Pair]? {
        guard local.count == uploaded.count, local.contains(where: { $0.fileUrl.hasPrefix("file://") }) else { return nil }
        let pairs: [Pair] = zip(local, uploaded).map { (previous: $0, served: $1) }
        let mayStay = pairs.allSatisfy { pair in
            pair.previous.type == pair.served.type && !pair.served.fileUrl.isEmpty
                && MediaCopyRetention.keepsCopy(of: pair.previous, messageFlags: messageFlags)
                && MediaCopyRetention.keepsCopy(of: pair.served, messageFlags: messageFlags)
        }
        return mayStay ? pairs : nil
    }

    static func settled(_ local: MeeshyMessageAttachment, as uploaded: MeeshyMessageAttachment) -> MeeshyMessageAttachment {
        guard local.fileUrl.hasPrefix("file://") else { return local }
        var piece = uploaded
        piece.thumbnailUrl = local.thumbnailUrl ?? uploaded.thumbnailUrl
        piece.thumbHash = local.thumbHash ?? uploaded.thumbHash
        piece.width = local.width ?? uploaded.width
        piece.height = local.height ?? uploaded.height
        piece.duration = local.duration ?? uploaded.duration
        piece.thumbnailColor = local.thumbnailColor
        piece.transcription = uploaded.transcription ?? local.transcription
        piece.capturedInApp = uploaded.capturedInApp || local.capturedInApp
        piece.origin = uploaded.origin ?? local.origin
        piece.audioKind = uploaded.audioKind ?? local.audioKind
        return piece
    }
}

extension MessagePersistenceActor {
    public func settleSentAttachments(localId: String, uploaded: [MeeshyMessageAttachment]) async throws {
        guard let changed = try await SentAttachmentSettlement(localId: localId, uploaded: uploaded).apply(in: dbWriter) else { return }
        postMessageStoreRefresh(conversationIds: [changed])
    }
}
