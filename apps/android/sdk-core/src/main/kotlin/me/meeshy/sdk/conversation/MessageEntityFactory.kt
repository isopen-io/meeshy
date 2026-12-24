package me.meeshy.sdk.conversation

import kotlinx.serialization.encodeToString
import me.meeshy.core.database.entity.MessageEntity
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.MessageEncryptionGuard
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.lifetime.MessageLifetimeDeadline
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.util.isoToEpochMillis

/** Un message en clair a été présenté à un fil chiffré : il n'est jamais écrit (fail-closed). */
internal class PlaintextInEncryptedThreadException(messageId: String) :
    IllegalStateException("Plaintext message $messageId refused in an end-to-end encrypted thread")

/**
 * The single place a Room [MessageEntity] row is built from an [ApiMessage] — the encode half
 * whose decode half is [toLocalMessage]. The recent-window persist, the gap-backfill persist,
 * the history page, the optimistic send and the send ACK used to each spell the five columns
 * out by hand; one path means a column added to the row (or a change of the payload encoding)
 * lands everywhere at once.
 *
 * The queryable columns (server id, sender, type, deletion, deadline, pin, encryption, counters,
 * search text) are derived from the message here and nowhere else: [refreshed] is also what the
 * in-place updaters and the backfill call, so the payload and its columns never disagree.
 */
internal object MessageEntityFactory {

    /**
     * A server-truth row: `payload` is the whole serialized message, `createdAt` its parsed
     * instant (epoch 0 when absent), `sendState` null. [conversationId] defaults to the
     * message's own; a conversation-scoped sync passes the conversation it is filing the page
     * under. A [threadEncrypted] thread refuses a plaintext message ([MessageEncryptionGuard]).
     * [readerId], the account that reads here, starts the device's own count of a lifetime that waits for this
     * reception ([MessageLifetimeDeadline.countedFrom]); without it the row waits for the served deadline.
     */
    fun cached(
        message: ApiMessage,
        cachedAt: Long,
        conversationId: String = message.conversationId,
        threadEncrypted: Boolean = false,
        readerId: String? = null,
    ): MessageEntity {
        if (MessageEncryptionGuard.verdict(threadEncrypted, message) is MessageEncryptionGuard.Verdict.Refused) {
            throw PlaintextInEncryptedThreadException(message.id)
        }
        return refreshed(
            row = MessageEntity(
                id = message.id,
                conversationId = conversationId,
                seq = null,
                payload = "",
                createdAt = isoToEpochMillis(message.createdAt),
                cachedAt = cachedAt,
                serverId = message.id,
                viewOnceOpenedAt = cachedAt.takeIf { message.isViewOnceOpenedByMe },
                expiresAt = MessageLifetimeDeadline.countedFrom(message, readerId, receivedAtMillis = cachedAt),
            ),
            message = message,
        )
    }

    /** An optimistic local row: the [cached] row tagged with its [LocalSendState], no server id yet. */
    fun local(
        message: ApiMessage,
        cachedAt: Long,
        state: LocalSendState,
        threadEncrypted: Boolean = false,
    ): MessageEntity = cached(message, cachedAt, threadEncrypted = threadEncrypted)
        .copy(sendState = state.name, serverId = null)

    /**
     * [row] when its message moves from [held] to [next]: the device's own count of a lifetime stands, or starts again at
     * [receivedAtMillis] when the gateway has just rewritten the line ([MessageLifetimeDeadline.keepsCount]).
     */
    fun recounted(
        row: MessageEntity,
        held: ApiMessage,
        next: ApiMessage,
        readerId: String?,
        receivedAtMillis: Long,
    ): MessageEntity {
        if (row.expiresAt != null && MessageLifetimeDeadline.keepsCount(held, next)) return row
        return row.copy(expiresAt = MessageLifetimeDeadline.countedFrom(next, readerId, receivedAtMillis))
    }

    /**
     * [row] re-derived from [message]: payload and queryable columns replaced, local columns kept. `expiresAt` is the
     * instant the row leaves this device, by its flame or by its lifetime ([MessageLifetimeDeadline.leavesAt]).
     */
    fun refreshed(row: MessageEntity, message: ApiMessage): MessageEntity = row.copy(
        payload = MeeshyApi.json.encodeToString(message),
        senderId = message.senderId ?: message.sender?.resolvedUserId,
        messageType = message.messageType,
        deletedAt = isoToEpochMillisOrNull(message.deletedAt),
        expiresAt = MessageLifetimeDeadline.leavesAt(message, counted = row.expiresAt),
        pinnedAt = isoToEpochMillisOrNull(message.pinnedAt),
        isEncrypted = message.isEncrypted == true,
        encryptionMode = message.encryptionMode,
        encryptedPayload = message.encryptedContent,
        contentText = MessageEncryptionGuard.searchableText(message),
        deliveredCount = message.deliveredCount,
        readCount = message.readCount,
        recipientCount = message.recipientCount ?: 0,
        viewOnceOpenedAt = row.viewOnceOpenedAt ?: row.cachedAt.takeIf { message.isViewOnceOpenedByMe },
        columnsBackfilled = true,
    )
}
