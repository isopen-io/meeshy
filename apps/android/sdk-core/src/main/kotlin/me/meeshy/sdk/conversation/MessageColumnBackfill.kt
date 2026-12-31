package me.meeshy.sdk.conversation

import androidx.room.withTransaction
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.serialization.decodeFromString
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.core.database.dao.MessageKeys
import me.meeshy.core.database.entity.MessageEntity
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ConversationEventDeltas
import me.meeshy.sdk.model.MinimalMessageSeed
import me.meeshy.sdk.model.sync.ThreadContiguity
import me.meeshy.sdk.net.MeeshyApi

/**
 * Derives the queryable columns of the rows written before they existed, from their payload.
 *
 * Done in Kotlin after the migration rather than in SQL (`json_extract` would couple the schema to
 * the JSON shape and block the first launch): the migration only appends the columns, this
 * pass fills them in small transactions, oldest first, off the main thread. Idempotent — a row is
 * claimed by `columnsBackfilled`, so a second run (or a killed first one) touches nothing twice.
 * A payload that no longer decodes is marked done with its columns left at their defaults: it
 * must not be retried forever, and the revalidation rewrites it from the server.
 */
@Singleton
public class MessageColumnBackfill @Inject internal constructor(
    private val database: MeeshyDatabase,
    private val messageDao: MessageDao,
) {

    /** Runs to completion; returns how many rows were processed. */
    public suspend fun run(batchSize: Int = DEFAULT_BATCH): Int {
        var processed = 0
        while (true) {
            val batch = database.withTransaction {
                val rows = messageDao.unbackfilled(batchSize)
                if (rows.isNotEmpty()) messageDao.upsertAll(rows.map(::derive))
                rows.size
            }
            if (batch == 0) return processed
            processed += batch
        }
    }

    /**
     * Seals every view-once THIS reader opened whose row still holds content (#15897): rows written before every write
     * derived the opening column, or before the merge sealed — `consumedByMe` in the payload, content intact. Idempotent:
     * a sealed row decodes to itself and is not rewritten. Room keeps no per-pass version, so it runs at each launch,
     * after [run] (which derives the column of the oldest rows first). Returns how many rows were sealed.
     */
    public suspend fun sealOpenedViewOnces(): Int = database.withTransaction {
        val outlived = mutableListOf<String>()
        val sealed = messageDao.openedViewOnceCandidates().mapNotNull { row ->
            val message = runCatching { MeeshyApi.json.decodeFromString<ApiMessage>(row.payload) }.getOrNull()
                ?: return@mapNotNull null
            val next = ConversationEventDeltas.sealedIfOpened(message, openedHere = row.viewOnceOpenedAt != null)
            if (next == message) return@mapNotNull null
            if (DedicatedTranslationRows.outlived(message, next)) outlived += DedicatedTranslationRows.keysOf(row, message, next)
            MessageEntityFactory.refreshed(row, next).bumped()
        }
        if (sealed.isNotEmpty()) messageDao.upsertAll(sealed)
        DedicatedTranslationRows.drop(database, outlived)
        sealed.size
    }

    /**
     * #26920 — removes every row an earlier version seeded with the text of a BANNER (« Message texte ») instead of the
     * message's own ([MinimalMessageSeed.holdsBannerText]). The thread's contiguity watermark goes back under the oldest one
     * removed, so its next read sweeps from there and brings the real messages back: never a silent hole. A thread never read
     * has no watermark to move; its first read serves them. A row without a date (filed at the epoch: the correction of a
     * notification) proves nothing of where to read from. Idempotent, and nothing seeds such a row any more. Returns how many
     * rows left.
     */
    public suspend fun dropBannerTexts(): Int = database.withTransaction {
        val lying = messageDao.uncompletedSeedCandidates().filter { row ->
            runCatching { MeeshyApi.json.decodeFromString<ApiMessage>(row.payload) }.getOrNull()
                ?.let(MinimalMessageSeed::holdsBannerText) == true
        }
        MessageChildRows.delete(database, lying.map { MessageKeys(it.id, it.serverId, it.conversationId) })
        lying.map { it.id }.chunked(DELETE_CHUNK).forEach { messageDao.deleteByIds(it) }
        lying.filter { it.createdAt > 0 }.groupBy { it.conversationId }
            .forEach { (conversationId, rows) -> rereadFrom(conversationId, rows.minOf { it.createdAt }) }
        lying.size
    }

    /**
     * The next read of [conversationId] sweeps from just under [createdAt], or from where it already would when that is lower
     * ([ThreadContiguity.sweepFrom], over what is still held).
     */
    private suspend fun rereadFrom(conversationId: String, createdAt: Long) {
        val syncMeta = database.syncMetaDao()
        val key = ThreadSyncKey.of(conversationId)
        val from = ThreadContiguity(syncMeta.watermark(key)).sweepFrom(messageDao.newestSyncedCreatedAt(conversationId)) ?: return
        syncMeta.setWatermark(key, minOf(from, createdAt - 1))
    }

    /** Fire-and-forget entry point for the startup hook: the columns, the seal of the opened view-onces, the banner texts. */
    public fun launchIn(scope: CoroutineScope): Job = scope.launch {
        try {
            run()
            sealOpenedViewOnces()
            dropBannerTexts()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Best effort: the rows left at columnsBackfilled = 0 are retried at the next launch.
        }
    }

    private fun derive(row: MessageEntity): MessageEntity {
        val message = try {
            MeeshyApi.json.decodeFromString<ApiMessage>(row.payload)
        } catch (_: Exception) {
            return row.copy(columnsBackfilled = true)
        }
        return MessageEntityFactory.refreshed(row, message).copy(
            serverId = row.serverId ?: message.id.takeIf { row.sendState == null },
            payload = row.payload,
            viewOnceOpenedAt = row.viewOnceOpenedAt ?: row.cachedAt.takeIf { message.isViewOnceOpenedByMe },
        )
    }

    private companion object {
        const val DEFAULT_BATCH = 200

        /** Under SQLite's 999 bound variables (API 26-29). */
        const val DELETE_CHUNK = 500
    }
}
