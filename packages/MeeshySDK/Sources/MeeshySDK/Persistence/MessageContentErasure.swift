import Foundation
import GRDB

/// Ce qui part de la base canonique AVEC le contenu d'un message qui cesse
/// d'exister pour ce lecteur (#19305).
///
/// `markDeleted` ne vidait que `content` : la pierre tombale gardait les URL,
/// légendes, vignettes et transcriptions de ses pièces, son lieu, son sticker
/// et ses traductions. Une vue unique détruite par le serveur gardait ses
/// traductions. Ces deux fonctions sont le site unique de cette purge.
enum MessageContentErasure {

    /// Une ligne SUPPRIMÉE ou ÉCHUE (`deletedAt` posé) perd tout ce qui doublait
    /// son texte. Une ligne vivante n'est jamais touchée.
    static func eraseTombstone(_ key: String, in db: Database) throws {
        try db.execute(
            sql: """
                UPDATE messages SET attachmentsJson = NULL, stickerJson = NULL,
                locationJson = NULL, trackedLinksJson = NULL
                WHERE (localId = ? OR serverId = ?) AND deletedAt IS NOT NULL
                """,
            arguments: [key, key]
        )
        try eraseBringMark(key, in: db)
        try eraseTranslations(key, in: db)
    }

    /// L'indicateur Bring dit la phrase du message supprimé (#26042) ; l'avis d'un message système reste.
    private static func eraseBringMark(_ key: String, in db: Database) throws {
        let stored = try Data.fetchOne(
            db, sql: "SELECT joinNoticeJson FROM messages WHERE (localId = ? OR serverId = ?) AND deletedAt IS NOT NULL",
            arguments: [key, key]
        )
        guard stored != nil, SystemNoticeColumn.withoutBring(stored) == nil else { return }
        try db.execute(
            sql: "UPDATE messages SET joinNoticeJson = NULL WHERE (localId = ? OR serverId = ?) AND deletedAt IS NOT NULL",
            arguments: [key, key]
        )
    }

    /// Les traductions d'un message, qu'on le désigne par son id local ou serveur.
    static func eraseTranslations(_ key: String, in db: Database) throws {
        let ids = try Row.fetchAll(
            db, sql: "SELECT localId, serverId FROM messages WHERE localId = ? OR serverId = ?", arguments: [key, key]
        ).flatMap { row -> [String] in [row["localId"], row["serverId"]].compactMap { $0 } }
        let keys = Array(Set(ids + [key]))
        _ = try TranslationRecord
            .filter(keys.contains(Column("messageLocalId")) || keys.contains(Column("messageServerId")))
            .deleteAll(db)
    }
}
