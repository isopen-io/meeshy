package me.meeshy.sdk.e2ee.libsignal

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import me.meeshy.sdk.conversation.LocalSendState
import me.meeshy.sdk.conversation.MessageCollaboratorHarness
import me.meeshy.sdk.conversation.runHarnessTest
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.outbox.OutboxEnqueueResult
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxRepository
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** #22297 — un texte né hors du fil d'une conversation chiffrée : scellé en file, ou gardé au coffre ; jamais en clair. */
@RunWith(RobolectricTestRunner::class)
class LibsignalEndToEndThreadOffThreadTest {
    private val sender = MeeshyUser(id = "me", username = "me")
    private val text = "Je te rappelle."

    private fun runtime(keeps: Boolean = true): EndToEndMessagingRuntime = mockk(relaxed = true) {
        coEvery { remember(any(), any(), any()) } returns keeps
    }

    private fun thread(
        harness: MessageCollaboratorHarness,
        runtime: EndToEndMessagingRuntime,
        outbox: OutboxRepository = harness.outbox,
    ) = LibsignalEndToEndThread(
        runtime, mockk(relaxed = true), harness.database, harness.database.messageDao(), outbox, harness.clock,
        mockk(relaxed = true), mockk(relaxed = true), mockk(relaxed = true),
    )

    private fun bubbles(harness: MessageCollaboratorHarness): Int =
        harness.database.openHelper.readableDatabase.query("SELECT * FROM messages").count

    /** Audit #22297 — une file pleine ne prend pas la ligne : la bulle ne reste pas « en cours » pour toujours, et le refus ne se dit pas parti. */
    @Test
    fun `a sealed-only send the outbox refuses leaves no bubble nor plaintext, and is not reported queued`() = runHarnessTest { harness ->
        val runtime = runtime()
        val full = mockk<OutboxRepository> {
            coEvery { enqueue(any(), any()) } returns null
            coEvery { tryEnqueue(any(), any()) } returns OutboxEnqueueResult.QueueFull(rowCount = 500, limit = 500)
        }

        val sent = runCatching { thread(harness, runtime, full).sendSealedOnly("c1", "peer", text, "fr", sender) }

        assertThat(sent.isFailure).isTrue()
        assertThat(bubbles(harness)).isEqualTo(0)
        coVerify(exactly = 1) { runtime.erase("me", any()) }
    }

    /** Audit #22297 — une mise en file qui lève ne laisse pas une bulle orpheline que le repli au coffre doublerait. */
    @Test
    fun `a sealed-only send whose enqueue throws leaves no orphan bubble behind`() = runHarnessTest { harness ->
        val runtime = runtime()
        val broken = mockk<OutboxRepository> {
            coEvery { enqueue(any(), any()) } throws IllegalStateException("disk")
            coEvery { tryEnqueue(any(), any()) } throws IllegalStateException("disk")
        }

        val sent = runCatching { thread(harness, runtime, broken).sendSealedOnly("c1", "peer", text, "fr", sender) }

        assertThat(sent.isFailure).isTrue()
        assertThat(bubbles(harness)).isEqualTo(0)
        coVerify(exactly = 1) { runtime.erase("me", any()) }
    }

    @Test
    fun `a sealed-only send queues a row that forbids the redirect and carries no plaintext`() = runHarnessTest { harness ->
        val cid = thread(harness, runtime()).sendSealedOnly("c1", "peer", text, "fr", sender)

        val row = harness.outbox.deliverable(OutboxLanes.forMessage("c1")).single()
        assertThat(row.payload).contains("\"sealedOnly\":true")
        assertThat(row.payload).doesNotContain(text)
        assertThat(harness.database.messageDao().find(cid)!!.payload).doesNotContain(text)
        assertThat(harness.cachedSendState(cid)).isEqualTo(LocalSendState.SENDING.name)
    }

    @Test
    fun `a kept text goes to the vault under a failed sealed bubble, with no outbox row`() = runHarnessTest { harness ->
        val runtime = runtime()

        assertThat(thread(harness, runtime).keepUnsent("c1", text, "fr", sender)).isTrue()

        val row = harness.database.messageDao().listForConversation("c1").single()
        assertThat(row.sendState).isEqualTo(LocalSendState.FAILED.name)
        assertThat(row.payload).doesNotContain(text)
        assertThat(harness.outbox.deliverable(OutboxLanes.forMessage("c1"))).isEmpty()
        coVerify(exactly = 1) { runtime.remember("me", match { it.text == text }, listOf(row.id)) }
    }

    @Test
    fun `a vault that refuses keeps nothing and writes no bubble`() = runHarnessTest { harness ->
        assertThat(thread(harness, runtime(keeps = false)).keepUnsent("c1", text, "fr", sender)).isFalse()

        assertThat(harness.database.openHelper.readableDatabase.query("SELECT * FROM messages").count).isEqualTo(0)
    }
}
