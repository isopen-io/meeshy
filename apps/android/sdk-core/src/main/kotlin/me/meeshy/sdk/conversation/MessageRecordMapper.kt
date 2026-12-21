package me.meeshy.sdk.conversation

import kotlinx.serialization.decodeFromString
import me.meeshy.core.database.entity.MessageEntity
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.net.MeeshyApi
import timber.log.Timber

/**
 * The single mapper from a stored row to the domain message.
 *
 * `payload` carries every block the gateway served; the columns only overlay what this device
 * knows and the server does not: the view-once the reader already opened, the retry counter, the
 * last error. The Prisme Linguistique is applied at the read ([LocalMessage.displayContent] →
 * `LanguageResolver.preferredTranslation`): the original when no translation matches the reader's
 * languages, never `translations.first()`.
 *
 * Decoding a payload is the expensive step of a list refresh, so the result is memoized per
 * row (identity, `changeVersion`, payload): a row nobody wrote since the last read is not decoded again.
 */
internal object MessageRecordMapper {

    private const val CAPACITY = 512

    /** Keyed by the whole row: its `changeVersion` moves with every local write, its payload with every server one. */
    private val memo = object : LinkedHashMap<MessageEntity, LocalMessage>(CAPACITY, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<MessageEntity, LocalMessage>): Boolean =
            size > CAPACITY
    }

    fun map(row: MessageEntity): LocalMessage {
        synchronized(memo) { memo[row] }?.let { return it }
        return decode(row).also { synchronized(memo) { memo[row] = it } }
    }

    private fun decode(row: MessageEntity): LocalMessage {
        val decoded = MeeshyApi.json.decodeFromString<ApiMessage>(row.payload)
        val message = if (row.viewOnceOpenedAt != null && decoded.consumedByMe != true) {
            decoded.copy(consumedByMe = true)
        } else {
            decoded
        }
        return LocalMessage(
            message = message,
            sendState = sendStateOf(row),
            retryCount = row.retryCount,
            lastError = row.lastError,
        )
    }

    /**
     * The row's local delivery state, or [LocalSendState.SYNCED] when the column holds a value this build does
     * not know — a state a NEWER build wrote before a rollback. Never `LocalSendState.valueOf`, which throws:
     * the mapper decodes a LIST, so one undecodable row made the WHOLE thread unreadable, and the screen then
     * fell back on the network for content it already held (#25089).
     *
     * `SYNCED` is what `null` already means here, and it is the only neutral state (ADR 2026-12-20, « le repli
     * neutre d'un enum qui gouverne une action n'est pas celui d'un enum qui décore ») : `SENDING` would spin
     * the bubble forever for a send nobody will resume, and `FAILED` would show an error on a message that was
     * probably delivered AND invite a resend — a duplicate paid for a decoration. The column is not rewritten,
     * so the value survives for the build that knows it.
     */
    private fun sendStateOf(row: MessageEntity): LocalSendState {
        val stored = row.sendState ?: return LocalSendState.SYNCED
        return LocalSendState.fromDiskValue(stored) ?: run {
            Timber.w("Message row %s has unknown sendState %s: read as SYNCED", row.id, stored)
            LocalSendState.SYNCED
        }
    }
}
