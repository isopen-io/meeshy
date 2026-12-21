import Foundation
import GRDB

/// Ce que la base a fait de la copie locale d'une conversation dont la
/// passerelle annonce l'accès retiré.
public enum RevokedAccessLocalCopy: Sendable, Equatable {
    /// Conversation en clair : ses lignes sont parties, la passerelle les
    /// resservira si l'accès revient.
    case forgotten
    /// Conversation chiffrée de bout en bout : rien n'est supprimé.
    case keptSealed
}

/// **Une annonce d'accès retiré ne détruit jamais la copie locale d'une
/// conversation chiffrée de bout en bout** (#24409, suite de #24341 et #13060).
///
/// `conversation:obsoleted`, `conversation:join-error` (refus d'appartenance) et
/// un 403 / 404 / 410 REST viennent de la passerelle : aucun membre ne les
/// signe. En bout en bout, la ligne locale porte ce que la passerelle ne sait
/// pas resservir : les réactions et l'épingle reçues en signaux chiffrés
/// (#13142), et l'identifiant sous lequel le coffre libsignal range le clair.
/// La supprimer rend ce clair inatteignable. L'annonce FERME donc le fil et le
/// masque ; les lignes restent, et seuls un geste de cet appareil ou un signal
/// authentifié effacent.
///
/// Modèle de menace : serveur compromis, qui annonce une révocation pour faire
/// détruire la seule copie lisible d'une conversation ouverte. Hors du modèle :
/// un appareil qui n'a jamais appris la conversation chiffrée (ni mémoire du
/// compte, ni ligne scellée) croit la passerelle, et n'a alors aucun clair à
/// perdre pour elle.
enum RevokedAccessRows {

    /// La conversation est-elle chiffrée de bout en bout pour cet appareil ? La
    /// mémoire du compte ou une ligne `e2ee` le disent
    /// (`ServedSignalRows.conversationSealed`), ou n'importe quelle ligne
    /// scellée au sens de `ServedSignalAdmission.sealsRow` : dans le doute, on
    /// garde.
    static func conversationSealed(
        _ conversationId: String, remembered: ServedSignalAdmission.ConversationSeals?, in db: Database
    ) throws -> Bool {
        if try ServedSignalRows.conversationSealed(conversationId, remembered: remembered, in: db) { return true }
        let candidates = try MessageRecord.fetchCursor(
            db,
            sql: """
                SELECT * FROM messages
                WHERE conversationId = ? AND (isEncrypted = 1 OR (encryptionMode IS NOT NULL AND encryptionMode != ''))
                """,
            arguments: [conversationId]
        )
        while let record = try candidates.next() {
            if ServedSignalAdmission.sealsRow(record) { return true }
        }
        return false
    }
}

/// L'écriture de ce qu'une annonce d'accès retiré fait à la copie locale.
public struct RevokedAccessStore: Sendable {
    let persistence: MessagePersistenceActor

    public init(persistence: MessagePersistenceActor) {
        self.persistence = persistence
    }

    /// L'accès à `conversationId` est annoncé retiré. Le régime se lit et les
    /// lignes partent dans UNE transaction : une ligne scellée écrite entre les
    /// deux ne peut pas être emportée.
    @discardableResult
    public func relinquish(conversationId: String) async throws -> RevokedAccessLocalCopy {
        let remembered = persistence.conversationSeals
        let outcome = try await persistence.dbWriter.write { db -> RevokedAccessLocalCopy in
            if try RevokedAccessRows.conversationSealed(conversationId, remembered: remembered, in: db) {
                return .keptSealed
            }
            try MessageChildRows.deleteConversation(conversationId, in: db)
            return .forgotten
        }
        if outcome == .forgotten {
            postMessageStoreRefresh(conversationIds: [conversationId])
        }
        return outcome
    }
}
