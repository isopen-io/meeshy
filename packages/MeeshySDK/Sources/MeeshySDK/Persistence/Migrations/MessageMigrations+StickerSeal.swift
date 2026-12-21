import Foundation
import GRDB

/// **Le sticker d'un message chiffré de bout en bout ne s'écrit pas dans la base
/// des messages** (#23431, loi de #12999). Sa référence est un clair, qui ne vit
/// que dans le contenu chiffré, donc au coffre. Une version antérieure a pu en
/// écrire une (bulle optimiste d'un sticker refusé, descripteur servi sur une
/// ligne chiffrée) : la colonne se vide et le type `sticker` redevient `text`,
/// celui que la passerelle sert. Les octets libérés sont mis à zéro.
struct MessagesEndToEndStickerSealMigration: DatabaseMigration {
    let identifier = "messages_e2ee_sticker_sealed_v1"

    func migrate(_ db: Database) throws {
        try db.withSecureDelete {
            try db.execute(sql: """
                UPDATE messages SET stickerJson = NULL,
                    messageType = CASE WHEN messageType = 'sticker' THEN 'text' ELSE messageType END
                WHERE isEncrypted = 1 AND encryptionMode = '\(E2EEWire.mode)'
                  AND (stickerJson IS NOT NULL OR messageType = 'sticker')
                """)
        }
    }
}
