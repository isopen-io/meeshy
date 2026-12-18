import Foundation
import GRDB

/// Ce que la base sait du régime d'une ligne et de sa conversation, pour
/// `ServedSignalAdmission` (#24408).
enum ServedSignalRows {

    /// La conversation est-elle apprise chiffrée de bout en bout ? La mémoire du
    /// compte le dit (`remembered`), ou la base : elle y tient déjà une ligne
    /// chiffrée de bout en bout, et le bout en bout ne se désactive pas (#12949).
    static func conversationSealed(
        _ conversationId: String, remembered: ServedSignalAdmission.ConversationSeals?, in db: Database
    ) throws -> Bool {
        if remembered?(conversationId) == true { return true }
        return try Bool.fetchOne(
            db,
            sql: "SELECT EXISTS(SELECT 1 FROM messages WHERE conversationId = ? AND isEncrypted = 1 AND encryptionMode = ?)",
            arguments: [conversationId, E2EEWire.mode]
        ) ?? false
    }

    /// Une réaction ou une épingle annoncée en clair s'applique-t-elle à cette ligne ?
    static func admits(
        _ record: MessageRecord, remembered: ServedSignalAdmission.ConversationSeals?, in db: Database
    ) throws -> Bool {
        guard !ServedSignalAdmission.sealsRow(record) else { return false }
        return !(try conversationSealed(record.conversationId, remembered: remembered, in: db))
    }

    /// La ligne visée par son identifiant local ou serveur ; absente, elle se
    /// jugera à son arrivée.
    static func admits(
        messageKey: String, remembered: ServedSignalAdmission.ConversationSeals?, in db: Database
    ) throws -> Bool {
        guard let record = try MessageRecord
            .filter(Column("localId") == messageKey || Column("serverId") == messageKey)
            .fetchOne(db) else { return true }
        return try admits(record, remembered: remembered, in: db)
    }
}

/// **L'écriture de ce que la passerelle annonce EN CLAIR** (`reaction:added`,
/// `reaction:removed`, `message:pinned`, `message:unpinned`), fil ouvert comme
/// fil fermé (#24408). Rien n'atteint une ligne scellée ni une conversation
/// apprise chiffrée de bout en bout (`ServedSignalAdmission`).
///
/// Les gestes de cet appareil et les signaux libsignal authentifiés n'entrent
/// pas ici : ils écrivent par `MessagePersistenceActor.appendReaction`,
/// `removeReaction` et `updatePinned`, que rien ne filtre.
public struct ServedSignalStore: Sendable {
    let persistence: MessagePersistenceActor

    public init(persistence: MessagePersistenceActor) {
        self.persistence = persistence
    }

    /// Une ligne encore absente garde la réaction, rejugée à son arrivée.
    public func appendReaction(
        localId: String, reactionId: String, messageId: String, participantId: String?,
        emoji: String, maxCount: Int? = nil, ownerUserId: String? = nil
    ) async throws {
        let currentUserId = await persistence.currentUserId
        try await persistence.mutateReactions(localId: localId, announced: true) { reactions in
            ReactionLedger.appending(
                reactions, reactionId: reactionId, messageId: messageId, emoji: emoji,
                participantId: participantId, ownerUserId: ownerUserId,
                currentUserId: currentUserId, maxCount: maxCount
            )
        }
    }

    public func removeReaction(
        localId: String, emoji: String, participantId: String?, ownerUserId: String? = nil,
        aggregateCount: Int? = nil, aggregateParticipantIds: [String]? = nil
    ) async throws {
        let currentUserId = await persistence.currentUserId
        let aggregate = aggregateCount.map {
            ReactionLedger.Aggregate(count: $0, participantIds: aggregateParticipantIds)
        }
        try await persistence.mutateReactions(localId: localId, announced: true) { reactions in
            ReactionLedger.removing(
                reactions, emoji: emoji, participantId: participantId,
                ownerUserId: ownerUserId, currentUserId: currentUserId, aggregate: aggregate
            )
        }
    }

    /// `pinnedAt: nil, pinnedBy: nil` désépingle.
    public func updatePinned(localId: String, pinnedAt: Date?, pinnedBy: String?) async throws {
        guard try await admits(messageKey: localId) else { return }
        try await persistence.updatePinned(localId: localId, pinnedAt: pinnedAt, pinnedBy: pinnedBy)
    }

    /// `message:hidden-for-me` : la passerelle annonce que ce compte a retiré
    /// ces messages de sa vue depuis un autre appareil, et aucun appareil ne le
    /// signe (#24493). Une ligne en clair part sans trace, la passerelle ne la
    /// resservira plus. Une ligne scellée (`ServedSignalAdmission.sealsRow`) est
    /// la seule adresse de son clair au coffre : elle se MASQUE, comme pour une
    /// suppression annoncée (#13060), et ni elle ni son clair ne sont supprimés.
    public func hideForMe(ids: [String], at date: Date = Date()) async throws {
        let sealed = try await persistence.purgeMessages(ids: ids, origin: .announced) { record in
            ServedSignalAdmission.sealsRow(record)
        }
        for localId in sealed {
            try await persistence.markDeleted(localId: localId, deletedAt: date, origin: .announced)
        }
    }

    /// Ce qui est annoncé en clair s'applique-t-il à ce message ?
    public func admits(messageKey: String) async throws -> Bool {
        let remembered = persistence.conversationSeals
        return try await persistence.dbWriter.read { db -> Bool in
            try ServedSignalRows.admits(messageKey: messageKey, remembered: remembered, in: db)
        }
    }
}
