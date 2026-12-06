package me.meeshy.sdk.outbox.senders

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import me.meeshy.core.common.IoDispatcher
import me.meeshy.core.database.dao.OutboxDao
import me.meeshy.core.database.dao.SyncMetaDao
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.core.database.entity.SyncMetaEntity
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxOwnerSource
import me.meeshy.sdk.outbox.OutboxState
import me.meeshy.sdk.outbox.OutboxTerminalHold
import me.meeshy.sdk.outbox.OutboxTerminalRetention
import me.meeshy.sdk.socket.RealtimeBinding
import timber.log.Timber

/**
 * Audit A1 (#19047) — which refused deletions finished their settlement. The drainer marks a row EXHAUSTED BEFORE it
 * settles it ([DeleteMessageHandler.onExhausted]), and nothing else ever lifts the tombstone of the message: a process
 * that dies in between, or while the server is asked, left a possibly LIVE message « deleted » for good. A settlement
 * that finished marks its row; [RefusedDeletionReplay] settles again the exhausted deletions that carry no mark.
 */
public interface RefusedDeletionMarks {
    public suspend fun markSettled(cmid: String)

    public suspend fun isSettled(cmid: String): Boolean

    /** Forgets the marks of the rows that left the queue (collected, retried): the marks stay bounded by the queue. */
    public suspend fun keepOnly(cmids: Set<String>)

    public companion object {
        /** No disk (tests, previews): every settlement counts as finished, nothing replays. */
        public val None: RefusedDeletionMarks = object : RefusedDeletionMarks {
            override suspend fun markSettled(cmid: String) = Unit

            override suspend fun isSettled(cmid: String): Boolean = true

            override suspend fun keepOnly(cmids: Set<String>) = Unit
        }
    }
}

/** The marks, as `sync_meta` keys of their own prefix — no schema change, purged with the account's other keys. */
@Singleton
internal class SyncMetaRefusedDeletionMarks @Inject constructor(
    private val syncMetaDao: SyncMetaDao,
    private val clock: CacheClock,
) : RefusedDeletionMarks {
    override suspend fun markSettled(cmid: String) = syncMetaDao.upsert(SyncMetaEntity(PREFIX + cmid, clock.nowMillis()))

    override suspend fun isSettled(cmid: String): Boolean = syncMetaDao.lastSyncedAt(PREFIX + cmid) != null

    override suspend fun keepOnly(cmids: Set<String>) {
        syncMetaDao.keysWithPrefix(PREFIX).filterNot { it.removePrefix(PREFIX) in cmids }.forEach { syncMetaDao.delete(it) }
    }

    private companion object {
        const val PREFIX = "outbox:refused-deletion-settled:"
    }
}

/**
 * Audit A1 — at each session start (the session opening attaches every [RealtimeBinding]), every exhausted deletion of the
 * signed-in account whose settlement never finished (no mark) is settled again ([DeleteMessageHandler.replaySettlement]) —
 * but only while its message is still marked deleted and no other deletion of it is on its way (audit D1/D3). The message
 * read back by its id gives the live one back; the gateway's word that it is gone (`MESSAGE_NOT_FOUND`) confirms the
 * deletion; anything else — a page without it, no answer, a refusal that says nothing, an old proof of life — decides
 * nothing (#22341, #22423), and the row waits, unmarked, for the next session. Each decided settlement marks its row, so
 * it replays once; a row of another account waits for that account, and a row without an author (queued before
 * authorship) is never attributed to the one signed in.
 */
@Singleton
public class RefusedDeletionReplay @Inject constructor(
    private val outboxDao: OutboxDao,
    private val owner: OutboxOwnerSource,
    private val marks: RefusedDeletionMarks,
    private val handler: DeleteMessageHandler,
    @IoDispatcher private val io: CoroutineDispatcher,
) : RealtimeBinding {

    private var scope: CoroutineScope? = null

    override fun attach() {
        detach()
        CoroutineScope(SupervisorJob() + io).also { scope = it }.launch {
            try {
                replay()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Timber.w(e, "Rejeu des suppressions refusées en échec")
            }
        }
    }

    override fun detach() {
        scope?.coroutineContext?.get(Job)?.cancel()
        scope = null
    }

    /** How many settlements the replay decided; a row whose read proved nothing waits, unmarked, for the next session. */
    internal suspend fun replay(): Int {
        val exhausted = outboxDao.byKind(OutboxKind.DELETE_MESSAGE.name).filter { it.state == OutboxState.EXHAUSTED.name }
        marks.keepOnly(exhausted.mapTo(HashSet()) { it.cmid })
        val signedIn = owner.currentOwnerId() ?: return 0
        val due = exhausted.filter { it.ownerId == signedIn && !marks.isSettled(it.cmid) }
        return due.count { row -> handler.replaySettlement(row) }
    }
}

/**
 * Audit F1 (#18909) — a refused deletion whose settlement is not marked still has its message tombstoned on this device,
 * and its row is the only thing that tells the replay so: the queue holds it, up to a long bound
 * ([OutboxTerminalRetention.UNSETTLED_DELETION_BOUND_MS]), against BOTH its collectors — the boot recovery's ten minutes and
 * the daily retention pass's seven days (audit 3, constat 2).
 */
internal class RefusedDeletionHold @Inject constructor(private val marks: RefusedDeletionMarks) : OutboxTerminalHold {
    override suspend fun holds(row: OutboxEntity, nowMs: Long): Boolean = marks.awaitsSettlement(row, nowMs)
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class RefusedDeletionModule {
    @Binds
    abstract fun marks(impl: SyncMetaRefusedDeletionMarks): RefusedDeletionMarks

    @Binds
    abstract fun terminalHold(impl: RefusedDeletionHold): OutboxTerminalHold

    @Binds
    @IntoSet
    abstract fun replay(binding: RefusedDeletionReplay): RealtimeBinding
}

internal suspend fun RefusedDeletionMarks.awaitsSettlement(row: OutboxEntity, nowMs: Long): Boolean =
    row.kind == OutboxKind.DELETE_MESSAGE.name &&
        row.updatedAt >= nowMs - OutboxTerminalRetention.UNSETTLED_DELETION_BOUND_MS &&
        !isSettled(row.cmid)
