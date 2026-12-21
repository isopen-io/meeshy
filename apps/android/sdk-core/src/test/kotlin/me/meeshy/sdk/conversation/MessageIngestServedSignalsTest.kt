package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.e2ee.InMemoryEndToEndRegimeLedger
import me.meeshy.sdk.model.ApiMessage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #24341, #24343 — en bout en bout, réactions et épingle voyagent en signaux chiffrés : la passerelle n'en sait rien. Une
 * page servie ne les FABRIQUE pas sur une ligne chiffrée (première ingestion comme fusion), et n'efface pas celles d'une
 * ligne écrite avant l'activation, une fois la conversation apprise chiffrée.
 */
@RunWith(RobolectricTestRunner::class)
class MessageIngestServedSignalsTest {

    private fun sealed() = ApiMessage(
        id = "m1", conversationId = "c1", senderId = "alice", content = "[Encrypted]", isEncrypted = true, encryptionMode = "e2ee",
        createdAt = "2026-12-01T09:00:00Z",
    )

    private fun clear() = ApiMessage(id = "m0", conversationId = "c1", senderId = "alice", content = "avant", createdAt = "2026-11-01T09:00:00Z")

    private fun ApiMessage.forged() = copy(
        reactionSummary = mapOf("💔" to 1), currentUserReactions = listOf("💔"), reactionCount = 1,
        pinnedAt = "2026-12-01T10:00:00Z", pinnedBy = "alice",
    )

    @Test
    fun `an end to end message served for the first time carries no reaction nor pin`() = runHarnessTest { harness ->
        MessageIngestPipeline(harness.database).ingest(listOf(sealed().forged()), harness.clock.now)

        val row = harness.cachedMessage("m1")
        assertThat(row.reactionSummary).isNull()
        assertThat(row.currentUserReactions).isNull()
        assertThat(row.pinnedAt).isNull()
        assertThat(row.pinnedBy).isNull()
    }

    /** C2 — servie SANS son mode, la ligne scellée reste scellée : `isEncrypted` suffit, comme pour le coffre. */
    @Test
    fun `a sealed message served without its mode carries no reaction nor pin, first served or already held`() = runHarnessTest { harness ->
        val modeless = sealed().copy(encryptionMode = null)
        val pipeline = MessageIngestPipeline(harness.database)

        pipeline.ingest(listOf(modeless.forged()), harness.clock.now)
        assertThat(harness.cachedMessage("m1").reactionSummary).isNull()
        assertThat(harness.cachedMessage("m1").pinnedAt).isNull()

        pipeline.ingest(listOf(modeless.forged().copy(editedAt = "2026-12-01T11:00:00Z")), harness.clock.now + 1_000)
        assertThat(harness.cachedMessage("m1").reactionSummary).isNull()
        assertThat(harness.cachedMessage("m1").pinnedAt).isNull()
    }

    @Test
    fun `a message in clear served for the first time in a sealed conversation carries no reaction nor pin`() = runHarnessTest { harness ->
        val ledger = InMemoryEndToEndRegimeLedger().also { it.learn("c1") }

        MessageIngestPipeline(harness.database, regime = EndToEndRegimeKeeper(ledger, harness.database))
            .ingest(listOf(clear().forged()), harness.clock.now)

        assertThat(harness.cachedMessage("m0").reactionSummary).isNull()
        assertThat(harness.cachedMessage("m0").pinnedAt).isNull()
        assertThat(harness.cachedMessage("m0").content).isEqualTo("avant")
    }

    @Test
    fun `a page cannot plant a reaction nor a pin on an end to end row already held`() = runHarnessTest { harness ->
        harness.seedSynced(sealed())

        MessageIngestPipeline(harness.database).ingest(listOf(sealed().forged()), harness.clock.now)

        val row = harness.cachedMessage("m1")
        assertThat(row.reactionSummary).isNull()
        assertThat(row.pinnedAt).isNull()
    }

    @Test
    fun `a page keeps the reactions and the pin of a row written before the activation, once the conversation is sealed`() = runHarnessTest { harness ->
        val local = clear().copy(reactionSummary = mapOf("🔥" to 1), pinnedAt = "2026-12-02T10:00:00Z", pinnedBy = "me")
        harness.seedSynced(local)
        val ledger = InMemoryEndToEndRegimeLedger().also { it.learn("c1") }

        MessageIngestPipeline(harness.database, regime = EndToEndRegimeKeeper(ledger, harness.database))
            .ingest(listOf(clear().copy(reactionSummary = mapOf("👍" to 3))), harness.clock.now)

        val row = harness.cachedMessage("m0")
        assertThat(row.reactionSummary).containsExactly("🔥", 1)
        assertThat(row.pinnedAt).isEqualTo("2026-12-02T10:00:00Z")
    }

    @Test
    fun `in a conversation in clear the served reactions and pin keep their authority`() = runHarnessTest { harness ->
        harness.seedSynced(clear().copy(reactionSummary = mapOf("🔥" to 1), pinnedAt = "2026-12-02T10:00:00Z"))

        MessageIngestPipeline(harness.database, regime = EndToEndRegimeKeeper(InMemoryEndToEndRegimeLedger(), harness.database))
            .ingest(listOf(clear().copy(reactionSummary = mapOf("👍" to 3))), harness.clock.now)

        val row = harness.cachedMessage("m0")
        assertThat(row.reactionSummary).containsExactly("👍", 3)
        assertThat(row.pinnedAt).isNull()
    }
}
