package me.meeshy.sdk.outbox.senders

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import me.meeshy.sdk.conversation.EndToEndRegimeKeeper
import me.meeshy.sdk.conversation.MessageCollaboratorHarness
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.conversation.runHarnessTest
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.e2ee.PlaintextErasureLedger
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.outbox.DeletionRefusal
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxOwnerSource
import me.meeshy.sdk.outbox.OutboxRepository
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class RefusedDeletionReplayAttackTest {

    private fun sealed(id: String, at: String) = ApiMessage(
        id = id, conversationId = CONVERSATION, senderId = "me", content = "[Encrypted]", createdAt = at,
        isEncrypted = true, encryptionMode = "e2ee",
    )

    @Test
    fun `a replay never erases the plaintext of a message an earlier settlement already gave back alive`() =
        runHarnessTest { harness ->
            harness.seedSynced(sealed("m1", T1))
            harness.seedSynced(sealed("m9", T9))
            val erasures = PlaintextErasureLedger(harness.database, harness.clock) { "me" }
            val queue = OutboxRepository(harness.database, harness.database.outboxDao(), OutboxOwnerSource { "me" })
            val api = mockk<MessageApi> {
                coEvery { listAround(CONVERSATION, "m1", any()) } returns ApiResponse(success = true, data = listOf(sealed("m1", T1)))
            }
            val repo = MessageRepository(
                api,
                mockk(relaxed = true),
                harness.database,
                harness.database.messageDao(),
                harness.database.syncMetaDao(),
                queue,
                harness.clock,
                regime = EndToEndRegimeKeeper(EndToEndRegimeLedger.None, harness.database),
                erasures = erasures,
            )
            repo.deleteOptimistic("m1")
            val row = queue.deliverable(OutboxLanes.forMessage(CONVERSATION)).single()
            queue.markExhausted(row.cmid, "Refused: HTTP 403 FORBIDDEN")

            DeleteMessageHandler(mockk(relaxed = true), repo).onExhausted(harness.database.outboxDao().byKind("DELETE_MESSAGE").single())
            assertThat(harness.cachedMessage("m1").deletedAt).isNull()
            assertThat(erasures.pending("me", 100)).isEmpty()

            coEvery { api.listAround(CONVERSATION, "m1", any()) } returns ApiResponse(success = true, data = listOf(sealed("m9", T9)))
            val marks = SyncMetaRefusedDeletionMarks(harness.database.syncMetaDao(), harness.clock)
            RefusedDeletionReplay(
                harness.database.outboxDao(),
                OutboxOwnerSource { "me" },
                marks,
                DeleteMessageHandler(mockk(relaxed = true), repo, settledMarks = marks),
                Dispatchers.Unconfined,
            ).replay()

            assertThat(harness.cachedMessage("m1").deletedAt).isNull()
            assertThat(erasures.pending("me", 100).flatMap { it.messageKeys("me") }).doesNotContain("m1")
        }

    /**
     * Audit D1 — the drainer's own settlement, a message already given back alive: the read served a page without it (a
     * history floor, #22313), and the gateway's refusal said « gone ». Neither is a proof for a message that is not marked
     * deleted: its plaintext is not erased. The page alone decides nothing at all (#22341).
     */
    @Test
    fun `an absent read never erases the plaintext of a message that is not marked deleted`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", T1))
        val erasures = PlaintextErasureLedger(harness.database, harness.clock) { "me" }
        val api = mockk<MessageApi> {
            coEvery { listAround(CONVERSATION, "m1", any()) } returns ApiResponse(success = true, data = listOf(sealed("m9", T9)))
        }
        val repo = MessageRepository(
            api,
            mockk(relaxed = true),
            harness.database,
            harness.database.messageDao(),
            harness.database.syncMetaDao(),
            OutboxRepository(harness.database, harness.database.outboxDao(), OutboxOwnerSource { "me" }),
            harness.clock,
            regime = EndToEndRegimeKeeper(EndToEndRegimeLedger.None, harness.database),
            erasures = erasures,
        )

        assertThat(repo.settleRefusedDeletion(CONVERSATION, "m1")).isFalse()
        coEvery { api.listAround(CONVERSATION, "m1", any()) } returns ApiResponse(success = false)
        assertThat(repo.settleRefusedDeletion(CONVERSATION, "m1", refusal = DeletionRefusal.GONE)).isTrue()

        assertThat(harness.cachedMessage("m1").deletedAt).isNull()
        assertThat(erasures.pending("me", 100)).isEmpty()
    }

    /**
     * Audit D3 — a newer deletion of the same message waits in the queue: the tombstone the message carries is its own, the
     * replay of the older row neither reads nor lifts it, and marks the old row settled.
     */
    @Test
    fun `a replay leaves the tombstone of a newer deletion still waiting in the queue`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", T1))
        val erasures = PlaintextErasureLedger(harness.database, harness.clock) { "me" }
        val queue = OutboxRepository(harness.database, harness.database.outboxDao(), OutboxOwnerSource { "me" })
        val api = mockk<MessageApi> {
            coEvery { listAround(CONVERSATION, "m1", any()) } returns ApiResponse(success = true, data = listOf(sealed("m1", T1)))
        }
        val repo = MessageRepository(
            api,
            mockk(relaxed = true),
            harness.database,
            harness.database.messageDao(),
            harness.database.syncMetaDao(),
            queue,
            harness.clock,
            regime = EndToEndRegimeKeeper(EndToEndRegimeLedger.None, harness.database),
            erasures = erasures,
        )
        repo.deleteOptimistic("m1")
        queue.markExhausted(queue.deliverable(OutboxLanes.forMessage(CONVERSATION)).single().cmid, "Refused: HTTP 403 FORBIDDEN")
        DeleteMessageHandler(mockk(relaxed = true), repo).onExhausted(harness.database.outboxDao().byKind("DELETE_MESSAGE").single())
        repo.deleteOptimistic("m1")
        assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()

        val marks = SyncMetaRefusedDeletionMarks(harness.database.syncMetaDao(), harness.clock)
        RefusedDeletionReplay(
            harness.database.outboxDao(),
            OutboxOwnerSource { "me" },
            marks,
            DeleteMessageHandler(mockk(relaxed = true), repo, settledMarks = marks),
            Dispatchers.Unconfined,
        ).replay()

        assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
        coVerify(exactly = 1) { api.listAround(CONVERSATION, "m1", any()) }
        assertThat(erasures.pending("me", 100)).isEmpty()
    }

    private companion object {
        const val CONVERSATION = "c1"
        const val T1 = "2026-06-01T10:00:00Z"
        const val T9 = "2026-06-09T10:00:00Z"
    }
}
