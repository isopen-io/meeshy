package me.meeshy.sdk.outbox.senders

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import me.meeshy.sdk.conversation.EndToEndRegimeKeeper
import me.meeshy.sdk.conversation.MessageCollaboratorHarness
import me.meeshy.sdk.conversation.MessageRepository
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
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Audit F1 (#18909) — the replay of refused deletions reads the EXHAUSTED rows still in the queue, and the boot recovery
 * (priority -100, at creation and at every foreground) collects the disposable terminal rows older than ten minutes BEFORE the
 * session opens and attaches the replay. A row whose settlement never finished is the only trace of a message that may be
 * alive on the server yet « deleted » here for good: it is held until its settlement is marked (bounded, long).
 */
@RunWith(RobolectricTestRunner::class)
class RefusedDeletionSurvivesRetentionTest {

    private fun message(id: String) =
        ApiMessage(id = id, conversationId = CONVERSATION, senderId = "me", content = "bonjour", createdAt = T1)

    private fun MessageCollaboratorHarness.queue() =
        OutboxRepository(database, database.outboxDao(), OutboxOwnerSource { "me" })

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

    private fun MessageCollaboratorHarness.replay(repo: MessageRepository, marks: SyncMetaRefusedDeletionMarks) =
        RefusedDeletionReplay(
            database.outboxDao(),
            OutboxOwnerSource { "me" },
            marks,
            DeleteMessageHandler(mockk(relaxed = true), repo, settledMarks = marks),
            Dispatchers.Unconfined,
        )

    private fun MessageCollaboratorHarness.hook(queue: OutboxRepository, marks: RefusedDeletionMarks) =
        OutboxBootRecoveryHook(queue, mockk<MediaBlobStore>(relaxed = true), marks)

    /** The process died while settling: the row is exhausted, unmarked, and its age is [agoMs]. */
    private suspend fun MessageCollaboratorHarness.exhaustedAgo(queue: OutboxRepository, agoMs: Long): String {
        val row = queue.deliverable(OutboxLanes.forMessage(CONVERSATION)).single()
        queue.markExhausted(row.cmid, "Refused: HTTP 403 FORBIDDEN")
        val exhausted = checkNotNull(database.outboxDao().find(row.cmid))
        database.outboxDao().updateState(row.cmid, "EXHAUSTED", exhausted.attempts, System.currentTimeMillis() - agoMs)
        return row.cmid
    }

    @Test
    fun `a refused deletion the process never finished settling is given back when the app reopens after the retention window`() =
        runHarnessTest { harness ->
            harness.seedSynced(message("m1"))
            val api = mockk<MessageApi> {
                coEvery { listAround(CONVERSATION, "m1", any()) } returns ApiResponse(success = true, data = listOf(message("m1")))
            }
            val queue = harness.queue()
            val repo = harness.repository(api, queue)
            val marks = harness.marks()
            repo.deleteOptimistic("m1")
            harness.exhaustedAgo(queue, ELEVEN_MINUTES)

            harness.hook(queue, marks).onAppCreate()
            harness.replay(repo, marks).replay()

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

            harness.hook(queue, marks).onForeground()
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

        harness.hook(queue, marks).onAppCreate()

        assertThat(harness.database.outboxDao().find(cmid)).isNull()
    }

    @Test
    fun `an unsettled refusal is not held forever, the long bound collects it`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1"))
        val queue = harness.queue()
        val marks = harness.marks()
        harness.repository(mockk(relaxed = true), queue).deleteOptimistic("m1")
        val cmid = harness.exhaustedAgo(queue, THIRTY_ONE_DAYS)

        harness.hook(queue, marks).onAppCreate()

        assertThat(harness.database.outboxDao().find(cmid)).isNull()
    }

    private companion object {
        const val CONVERSATION = "c1"
        const val T1 = "2026-06-01T10:00:00Z"
        const val ELEVEN_MINUTES = 11 * 60_000L
        const val THIRTY_ONE_DAYS = 31L * 24 * 60 * 60_000L
    }
}
