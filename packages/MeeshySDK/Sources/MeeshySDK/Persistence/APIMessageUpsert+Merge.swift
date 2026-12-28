import Foundation
import GRDB

extension APIMessageUpsert {

    struct MergeGuards {
        let keepLocalPlaintext: Bool
        let pendingEdit: Bool
        let pendingDelete: Bool
        let staleLiveCall: Bool
        let pendingReaction: Bool
        /// #13142 — la ligne d'une conversation chiffrée de bout en bout : ses
        /// réactions et sa suppression pour tous voyagent en signaux chiffrés,
        /// la passerelle n'en sait rien. Une page servie peut au plus masquer
        /// la ligne (`deletedAt`), jamais la démasquer ni effacer ses réactions.
        /// Le régime est celui de la CONVERSATION autant que de la ligne
        /// (#24408) : un message écrit avant l'activation y est tenu aussi.
        let signalsAreLocal: Bool
    }

    static func mergeGuards(
        existing: MessageRecord,
        api: APIMessage,
        columns: IncomingColumns,
        pending: PendingMutations,
        conversationSealed: Bool = false
    ) -> MergeGuards {
        MergeGuards(
            keepLocalPlaintext: api.isEncrypted == true
                // #12999 — un message chiffré de bout en bout ne garde jamais son
                // clair dans cette base : il vit dans le coffre libsignal.
                && api.encryptionMode != E2EEWire.mode
                && !existing.isEncrypted
                && !(existing.content ?? "").isEmpty
                // Le littéral servi n'est pas un clair local : une ligne née
                // ainsi (rattrapage sans drapeau, #12916) redevient chiffrée.
                && existing.content != E2EEWire.contentPlaceholder,
            pendingEdit: pending.edits.contains(api.id),
            pendingDelete: pending.deletes.contains(api.id),
            staleLiveCall: CallSummaryMetadata.isStaleLiveSnapshot(
                existing: existing.callSummaryJson,
                incoming: columns.callSummaryJson
            ),
            pendingReaction: pending.reactions.contains(api.id),
            signalsAreLocal: !ServedSignalAdmission.applies(conversationSealed: conversationSealed, to: existing)
                || ServedSignalAdmission.sealsRow(api)
        )
    }

    static func merged(
        _ existing: MessageRecord,
        api: APIMessage,
        columns: IncomingColumns,
        reply: MessagePersistenceActor.IngestedReply,
        pending: PendingMutations,
        conversationSealed: Bool = false,
        tombstoneStands: Bool = false
    ) -> MessageRecord {
        guard !tombstoneStands else { return MessageTombstone.kept(existing, api: api) }
        let guards = mergeGuards(
            existing: existing, api: api, columns: columns, pending: pending, conversationSealed: conversationSealed
        )
        // La charge ne peut pas lever cette suppression : elle n'écrit donc rien dessous (#26403).
        let deletionIsKept = guards.signalsAreLocal || guards.pendingDelete
        guard existing.deletedAt == nil || api.deletedAt != nil || !deletionIsKept else {
            return MessageTombstone.kept(existing, api: api)
        }
        var record = mergedContent(existing, api: api, columns: columns, guards: guards)
        record = mergedNature(record, api: api, columns: columns, guards: guards)
        record = mergedReferences(record, api: api, columns: columns, reply: reply)
        record = mergedMedia(record, api: api, columns: columns, guards: guards)
        record = mergedSender(record, api: api, columns: columns)
        guard record.viewOnceOpenedAt != nil || api.consumedByMe == true else { return record }
        record.sealAsOpenedViewOnce(at: Date())
        record.deletedAt = existing.deletedAt
        return record
    }

    static func mergedContent(
        _ record: MessageRecord,
        api: APIMessage,
        columns: IncomingColumns,
        guards: MergeGuards
    ) -> MessageRecord {
        var next = record
        if !guards.keepLocalPlaintext && !guards.pendingEdit && !guards.pendingDelete && !guards.staleLiveCall {
            next.content = api.content
        }
        next.serverId = api.id
        next.createdAt = api.createdAt
        next.sentAt = api.createdAt
        next.cachedTimeString = columns.timeString
        if !guards.pendingEdit {
            next.isEdited = api.isEdited ?? false
            next.editedAt = api.editedAt
            // #11375 — l'auteur ne s'écrit que si la charge le DIT : une projection
            // qui ne le sélectionne pas n'efface pas ce qu'un `message:edited` a écrit.
            if api.editAuthorship.servesEditor { next.editedById = api.editAuthorship.servedEditorId }
        }
        if !guards.pendingDelete {
            next.deletedAt = guards.signalsAreLocal ? (record.deletedAt ?? api.deletedAt) : api.deletedAt
        }
        if !guards.keepLocalPlaintext {
            next.isEncrypted = api.isEncrypted ?? next.isEncrypted
            next.encryptionMode = api.encryptionMode ?? next.encryptionMode
        }
        next.servedClientMessageId = api.clientMessageId ?? next.servedClientMessageId
        return next
    }

    static func mergedNature(
        _ record: MessageRecord,
        api: APIMessage,
        columns: IncomingColumns,
        guards: MergeGuards
    ) -> MessageRecord {
        var next = record
        next.messageSource = api.messageSource ?? next.messageSource
        next.messageType = api.messageType ?? next.messageType
        let contentReplaced = api.isEdited == true || api.deletedAt != nil
        next.joinNoticeJson = columns.joinNoticeJson
            ?? (contentReplaced ? SystemNoticeColumn.withoutBring(next.joinNoticeJson) : next.joinNoticeJson)
        next.callSummaryJson = guards.staleLiveCall
            ? next.callSummaryJson
            : (columns.callSummaryJson ?? next.callSummaryJson)
        next.locationJson = mergedPlaceJson(columns.locationJson, of: api, over: next.locationJson)
        next.stickerJson = columns.stickerJson ?? next.stickerJson
        next.trackedLinksJson = columns.trackedLinksJson ?? next.trackedLinksJson
        next.effectFlags = columns.effectFlags
        next.adoptServedOriginalLanguage(api.originalLanguage)
        next.expiresAt = api.expiresAt ?? next.expiresAt
        next.ephemeralDuration = api.ephemeralDuration ?? next.ephemeralDuration
        return next
    }

    /// Un écho qui ne prouve rien du lieu n'efface pas ce qu'une lecture en a déjà dit (#26614).
    static func mergedPlaceJson(_ served: String?, of api: APIMessage, over known: String?) -> String? {
        guard let place = api.location, let hint = place.hint,
              let held = MessageRecord.decodePlace(known, id: api.id),
              held.latitude == place.latitude, held.longitude == place.longitude,
              held.live != nil || (hint == .unread && held.hint == nil)
        else { return served ?? known }
        return known
    }

    static func mergedReferences(
        _ record: MessageRecord,
        api: APIMessage,
        columns: IncomingColumns,
        reply: MessagePersistenceActor.IngestedReply
    ) -> MessageRecord {
        var next = record
        next.replyToJson = reply.persisted(over: next.replyToJson)
        next.forwardedFromJson = columns.forwardedFromJson
        next.forwardedFromId = api.forwardedFromId ?? next.forwardedFromId
        next.forwardedFromConversationId = api.forwardedFromConversationId ?? next.forwardedFromConversationId
        next.replyToId = api.replyToId ?? next.replyToId
        next.storyReplyToId = api.storyReplyToId ?? next.storyReplyToId
        next.origin = api.origin?.rawValue ?? next.origin
        next.mentionedUsersJson = columns.mentionedUsersJson
        return next
    }

    static func mergedMedia(
        _ record: MessageRecord,
        api: APIMessage,
        columns: IncomingColumns,
        guards: MergeGuards
    ) -> MessageRecord {
        var next = record
        next.attachmentsJson = attachmentsJson(columns.attachmentsJson, keepingTracksOf: next.attachmentsJson, id: api.id)
        if !guards.pendingReaction && !guards.signalsAreLocal {
            next.reactionsJson = columns.reactionsJson
            next.reactionCount = columns.reactionCount
        }
        // Un envoi encore en vol n'a aucun accusé à garder, et la page prouve qu'il est arrivé (#26651).
        guard !api.receiptsAreLocal || next.state < .sent else { return next }
        next.adoptServedReceipts(
            deliveredCount: columns.deliveredCount, readCount: columns.readCount,
            recipientCount: api.recipientCount,
            deliveredToAllAt: api.deliveredToAllAt, readByAllAt: api.readByAllAt,
            computedState: columns.computedState
        )
        return next
    }

    static func mergedSender(
        _ record: MessageRecord,
        api: APIMessage,
        columns: IncomingColumns
    ) -> MessageRecord {
        var next = record
        next.senderId = columns.resolvedSenderUserId
        next.senderName = columns.senderName
        next.senderUsername = columns.senderUsername
        next.senderAvatarURL = columns.senderAvatarURL
        next.senderIsAnonymous = api.sender.map(\.isAnonymous) ?? next.senderIsAnonymous
        next.senderHasAccount = api.sender.map(\.hasAccount) ?? next.senderHasAccount
        next.senderRingJson = MessageRecord.servedSenderRingJson(api.sender, id: api.id) ?? next.senderRingJson
        return next
    }

    static func persistMerged(
        _ updated: MessageRecord,
        before: MessageRecord,
        api: APIMessage,
        in db: Database
    ) throws -> Bool {
        if api.deletedAt != nil {
            try MessagePlaintextErasures.confirmDeletion(of: before.localId, in: db)
        }
        if before.deletedAt != nil, updated.deletedAt == nil {
            try MessagePlaintextErasures.answerDeletion(of: before.localId, in: db)
        }
        let staysDeleted = api.deletedAt == nil && updated.deletedAt != nil
        let rowChanged = !upsertMutatedFieldsEqual(updated, before)
            || (!staysDeleted && api.updatedAt != nil && api.updatedAt != before.updatedAt)
        guard rowChanged else { return false }
        var row = updated
        row.updatedAt = api.updatedAt ?? Date()
        row.changeVersion += 1
        try row.update(db)
        guard row.localId != api.id else { return true }
        try MessageRecord.deleteOne(db, key: api.id)
        try PendingIdRecord(
            localId: row.localId, serverId: api.id,
            conversationId: api.conversationId, reconciledAt: Date()
        ).save(db)
        return true
    }

    static func inserted(
        api: APIMessage,
        columns: IncomingColumns,
        reply: MessagePersistenceActor.IngestedReply
    ) -> MessageRecord {
        var record = MessageRecord(
            localId: api.id, serverId: api.id,
            conversationId: api.conversationId,
            senderId: columns.resolvedSenderUserId,
            content: api.content,
            originalLanguage: api.originalLanguage ?? "fr",
            messageType: api.messageType ?? "text",
            messageSource: api.messageSource ?? "user",
            contentType: "text",
            state: columns.computedState,
            retryCount: 0, lastError: nil,
            isEncrypted: api.isEncrypted ?? false,
            encryptionMode: api.encryptionMode,
            encryptedPayload: nil,
            replyToId: api.replyToId,
            storyReplyToId: api.storyReplyToId,
            forwardedFromId: api.forwardedFromId,
            forwardedFromConversationId: api.forwardedFromConversationId,
            replyToJson: reply.persisted(over: nil),
            forwardedFromJson: columns.forwardedFromJson,
            expiresAt: api.expiresAt,
            effectFlags: columns.effectFlags,
            maxViewOnceCount: nil,
            viewOnceCount: 0,
            isEdited: api.isEdited ?? false,
            editedAt: api.editedAt,
            deletedAt: api.deletedAt,
            pinnedAt: nil,
            pinnedBy: nil,
            senderName: columns.senderName,
            senderUsername: columns.senderUsername,
            senderColor: nil,
            senderAvatarURL: columns.senderAvatarURL,
            deliveredCount: columns.deliveredCount,
            readCount: columns.readCount,
            deliveredToAllAt: api.deliveredToAllAt,
            readByAllAt: api.readByAllAt,
            createdAt: api.createdAt,
            sentAt: api.createdAt,
            deliveredAt: api.deliveredToAllAt,
            readAt: api.readByAllAt,
            updatedAt: api.updatedAt ?? Date(),
            attachmentsJson: columns.attachmentsJson,
            reactionsJson: columns.reactionsJson,
            reactionCount: columns.reactionCount,
            currentUserReactionsJson: nil,
            mentionedUsersJson: columns.mentionedUsersJson,
            cachedBubbleWidth: nil, cachedBubbleHeight: nil,
            cachedLastLineWidth: nil, cachedLineCount: nil,
            cachedTimestampInline: nil,
            layoutVersion: 0, layoutMaxWidth: nil,
            cachedTimeString: columns.timeString,
            changeVersion: 0,
            callSummaryJson: columns.callSummaryJson,
            joinNoticeJson: columns.joinNoticeJson,
            recipientCount: api.recipientCount ?? 0,
            locationJson: columns.locationJson,
            stickerJson: columns.stickerJson,
            ephemeralDuration: api.ephemeralDuration,
            trackedLinksJson: columns.trackedLinksJson,
            senderIsAnonymous: api.sender.map(\.isAnonymous), senderHasAccount: api.sender.map(\.hasAccount),
            senderRingJson: MessageRecord.servedSenderRingJson(api.sender, id: api.id) ?? nil
        )
        record.editedById = api.editedById
        record.servedClientMessageId = api.clientMessageId
        record.origin = api.origin?.rawValue
        if api.consumedByMe == true {
            record.sealAsOpenedViewOnce(at: Date())
        }
        return record
    }

    static func persistInserted(_ record: MessageRecord, api: APIMessage, in db: Database) throws {
        try record.insert(db)
        try PendingIdRecord(
            localId: api.id, serverId: api.id,
            conversationId: api.conversationId,
            reconciledAt: Date()
        ).save(db)
    }

    /// Les traductions servies se gardent selon la ligne que l'upsert vient d'écrire (`MessageEnrichmentLaw`) : une
    /// vue unique déjà ouverte (`consumedByMe` l'a scellée), un message chiffré de bout en bout, supprimé ou échu n'en
    /// garde aucune. **La loi se tient dans les deux sens** : ce qu'elle ne garde plus s'EFFACE ici, dans le même
    /// lot que le scellement. Une traduction arrivée par le socket quand le message vivait encore ne part qu'avec
    /// cet effacement (`MessageContentErasure`) — le REST est le seul chemin par lequel l'appareil apprend la mort.
    static func persistTranslations(for api: APIMessage, row: MessageRecord, in db: Database) throws {
        guard MessageEnrichmentLaw.keepsEnrichments(of: row) else {
            try MessageContentErasure.eraseTranslations(row.localId, in: db)
            return
        }
        guard let apiTranslations = api.translations, !apiTranslations.isEmpty else { return }
        let now = Date()
        for t in apiTranslations {
            let record = TranslationRecord(
                id: t.id,
                messageLocalId: api.id,
                messageServerId: api.id,
                targetLanguage: t.targetLanguage,
                translatedContent: t.translatedContent,
                translationModel: t.translationModel ?? "",
                confidenceScore: t.confidenceScore,
                sourceLanguage: t.sourceLanguage,
                receivedAt: now
            )
            try TranslationRecordWriter.upsert(record, in: db)
        }
    }
}
