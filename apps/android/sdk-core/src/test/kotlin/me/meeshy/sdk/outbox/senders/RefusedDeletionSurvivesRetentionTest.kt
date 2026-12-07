package me.meeshy.sdk.outbox.senders

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import me.meeshy.sdk.conversation.EndToEndRegimeKeeper
import me.meeshy.sdk.conversation.MessageCollaboratorHarness
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.conversation.MessageRetentionPurger
import me.meeshy.sdk.conversation.runHarnessTest
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.outbox.OutboxBootRecoveryHook
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxOwnerSource
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.socket.RealtimeSessionCoordinator
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Audit F1 (#18909) — the replay of refused deletions reads the EXHAUSTED rows still in the queue, and the boot recovery
 * (priority -100, at creation and at every foreground) collects the disposable terminal rows older than ten minutes BEFORE the
 * session opens and attaches the replay; the daily retention pass collects them after seven days. A row whose settlement
 * never finished is the only trace of a message that may be alive on the server yet « deleted » here for good: the queue
 * holds it against both collectors until its settlement is marked (bounded, long).
 */
@RunWith(RobolectricTestRunner::class)
class RefusedDeletionSurvivesRetentionTest {

    private fun message(id: String) =
        ApiMessage(id = id, conversationId = CONVERSATION, senderId = "me", content = "bonjour", createdAt = T1)

    /** The queue as the app builds it: its two collectors ask the hold of the refused deletions ([RefusedDeletionHold]). */
    private fun MessageCollaboratorHarness.queue() =
        OutboxRepository(database, database.outboxDao(), OutboxOwnerSource { "me" }, terminalHold = RefusedDeletionHold(marks()))

    private fun MessageCollaboratorHarness.repository(api: MessageApi, queue: OutboxRepository) = MessageRepository(
        api,
        mockk(relaxed = true),
        database,
        database.messageDao(),
        database.syncMetaDao(),
        queue,
        clock,
        regime = EndToEndRegimeKeeper(EndToEndRegimeLedger.None, database),
    )

    private fun MessageCollaboratorHarness.marks() = SyncMetaRefusedDeletionMarks(database.syncMetaDao(), clock)

    private fun MessageCollaboratorHarness.replay(
        repo: MessageRepository,
        marks: RefusedDeletionMarks,
        io: CoroutineDispatcher = Dispatchers.Unconfined,
    ) = RefusedDeletionReplay(
        database.outboxDao(),
        OutboxOwnerSource { "me" },
        marks,
        DeleteMessageHandler(mockk(relaxed = true), repo, settledMarks = marks),
        io,
    )

    /** The replay's real trigger in production: the session opening attaches every realtime binding, the replay among them. */
    private fun sessionOpening(replay: RefusedDeletionReplay) = RealtimeSessionCoordinator(
        socketManager = mockk(relaxed = true),
        messageSocketManager = mockk(relaxed = true),
        socialSocketManager = mockk(relaxed = true),
        categorySocketManager = mockk(relaxed = true),
        preferencesSocketManager = mockk(relaxed = true),
        preferencesSyncCoordinator = mockk(relaxed = true),
        callSignalManager = mockk(relaxed = true),
        bindings = setOf(replay),
    )

    /** Marks that tell when a settlement finished: the replay the session opening attaches runs on a scope of its own. */
    private class SettlementSignal(private val marks: RefusedDeletionMarks) : RefusedDeletionMarks by marks {
        private val settled = CompletableDeferred<Unit>()

        override suspend fun markSettled(cmid: String) {
            marks.markSettled(cmid)
            settled.complete(Unit)
        }

        suspend fun awaitSettlement() = withContext(Dispatchers.Default) { withTimeout(SETTLEMENT_TIMEOUT_MS) { settled.await() } }
    }

    private fun MessageCollaboratorHarness.dailyRetention(queue: OutboxRepository) = MessageRetentionPurger(
        database,
        database.messageDao(),
        database.pendingIdDao(),
        database.editRevisionDao(),
        database.ephemeralReceiptDao(),
        queue,
    )

    private fun hook(queue: OutboxRepository) = OutboxBootRecoveryHook(queue, mockk<MediaBlobStore>(relaxed = true))

    /** The process died while settling: the row is exhausted, unmarked, and its age is [agoMs]. */
    private suspend fun MessageCollaboratorHarness.exhaustedAgo(queue: OutboxRepository, agoMs: Long): String {
        val row = queue.deliverable(OutboxLanes.forMessage(CONVERSATION)).single()
        queue.markExhausted(row.cmid, "Refused: HTTP 403 FORBIDDEN")
        val exhausted = checkNotNull(database.outboxDao().find(row.cmid))
        database.outboxDao().updateState(row.cmid, "EXHAUSTED", exhausted.attempts, System.currentTimeMillis() - agoMs)
        return row.cmid
    }

    /**
     * Audit 3, constat 5 — through the replay's REAL trigger: the app reopens (boot recovery, which holds the row past its ten
     * minutes), then the session opens and attaches the replay as a realtime binding; nothing calls it by hand.
     */
    @Test
    fun `a refused deletion the process never finished settling is given back when the app reopens after the retention window`() =
        runHarnessTest { harness ->
            harness.seedSynced(message("m1"))
            val api = mockk<MessageApi> {
                coEvery { listAround(CONVERSATION, "m1", any()) } returns ApiResponse(success = true, data = listOf(message("m1")))
            }
            val queue = harness.queue()
            val repo = harness.repository(api, queue)
            val marks = SettlementSignal(harness.marks())
            repo.deleteOptimistic("m1")
            harness.exhaustedAgo(queue, ELEVEN_MINUTES)

            hook(queue).onAppCreate()
            sessionOpening(harness.replay(repo, marks, Dispatchers.IO)).onAuthenticatedChanged(isAuthenticated = true)
            marks.awaitSettlement()

            assertThat(harness.cachedMessage("m1").deletedAt).isNull()
            assertThat(harness.cachedMessage("m1").content).isEqualTo("bonjour")
        }

    @Test
    fun `a replay whose read proved nothing still settles after a foreground past the retention window`() =
        runHarnessTest { harness ->
            harness.seedSynced(message("m1"))
            val api = mockk<MessageApi> {
                coEvery { listAround(CONVERSATION, "m1", any()) } throws IOException("offline")
            }
            val queue = harness.queue()
            val repo = harness.repository(api, queue)
            val marks = harness.marks()
            repo.deleteOptimistic("m1")
            harness.exhaustedAgo(queue, ELEVEN_MINUTES)
            val replay = harness.replay(repo, marks)
            assertThat(replay.replay()).isEqualTo(0)

            hook(queue).onForeground()
            coEvery { api.listAround(CONVERSATION, "m1", any()) } returns ApiResponse(success = true, data = listOf(message("m1")))

            assertThat(replay.replay()).isEqualTo(1)
            assertThat(harness.cachedMessage("m1").deletedAt).isNull()
        }

    @Test
    fun `a settled refusal is collected once its window has passed`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1"))
        val queue = harness.queue()
        val marks = harness.marks()
        harness.repository(mockk(relaxed = true), queue).deleteOptimistic("m1")
        val cmid = harness.exhaustedAgo(queue, ELEVEN_MINUTES)
        marks.markSettled(cmid)

        hook(queue).onAppCreate()

        assertThat(harness.database.outboxDao().find(cmid)).isNull()
    }

    @Test
    fun `an unsettled refusal is not held forever, the long bound collects it`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1"))
        val queue = harness.queue()
        harness.repository(mockk(relaxed = true), queue).deleteOptimistic("m1")
        val cmid = harness.exhaustedAgo(queue, THIRTY_ONE_DAYS)

        hook(queue).onAppCreate()

        assertThat(harness.database.outboxDao().find(cmid)).isNull()
    }

    /**
     * Audit 3, constat 2 — the OTHER terminal collector: the daily retention pass (`RetentionWorker` →
     * `MessageRetentionPurger.run` → `OutboxRepository.collectExhausted`, seven days) removed from the eighth day the row the
     * boot recovery holds thirty. The replay then saw nothing, and the tombstone of a live message stayed for good.
     */
    @Test
    fun `the daily retention pass keeps an unsettled refusal until the long bound`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1"))
        val queue = harness.queue()
        harness.repository(mockk(relaxed = true), queue).deleteOptimistic("m1")
        val cmid = harness.exhaustedAgo(queue, EIGHT_DAYS)

        harness.dailyRetention(queue).run(harness.clock.now)

        assertThat(harness.database.outboxDao().find(cmid)).isNotNull()
    }

    @Test
    fun `the daily retention pass collects an unsettled refusal past the long bound`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1"))
        val queue = harness.queue()
        harness.repository(mockk(relaxed = true), queue).deleteOptimistic("m1")
        val cmid = harness.exhaustedAgo(queue, THIRTY_ONE_DAYS)

        harness.dailyRetention(queue).run(harness.clock.now)

        assertThat(harness.database.outboxDao().find(cmid)).isNull()
    }

    @Test
    fun `the daily retention pass collects a settled refusal once its week has passed`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1"))
        val queue = harness.queue()
        harness.repository(mockk(relaxed = true), queue).deleteOptimistic("m1")
        val cmid = harness.exhaustedAgo(queue, EIGHT_DAYS)
        harness.marks().markSettled(cmid)

        harness.dailyRetention(queue).run(harness.clock.now)

        assertThat(harness.database.outboxDao().find(cmid)).isNull()
    }

    private companion object {
        const val CONVERSATION = "c1"
        const val T1 = "2026-06-01T10:00:00Z"
        const val ELEVEN_MINUTES = 11 * 60_000L
        const val EIGHT_DAYS = 8L * 24 * 60 * 60_000L
        const val THIRTY_ONE_DAYS = 31L * 24 * 60 * 60_000L
        const val SETTLEMENT_TIMEOUT_MS = 10_000L
    }
}
