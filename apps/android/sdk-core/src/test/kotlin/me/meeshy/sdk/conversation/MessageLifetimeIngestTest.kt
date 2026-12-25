package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.outbox.OutboxOwnerSource
import me.meeshy.sdk.session.AccountFence
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** La durée de vie d'un message reçu se compte de sa réception ici, tant que l'échéance commune n'est pas servie (#26334). */
@RunWith(RobolectricTestRunner::class)
class MessageLifetimeIngestTest {

    private val now = Instant.parse("2026-12-24T12:00:00Z").toEpochMilli()

    private fun pipeline(harness: MessageCollaboratorHarness) =
        MessageIngestPipeline(harness.database, fence = AccountFence(OutboxOwnerSource { "me" }))

    private fun message(senderId: String = "awa", endsAt: String? = null) = ApiMessage(
        id = "m1",
        conversationId = "c1",
        senderId = senderId,
        content = "salut",
        createdAt = "2026-12-24T11:00:00Z",
        lifetimeSeconds = 3_600,
        lifetimeEndsAt = endsAt,
    )

    private suspend fun MessageCollaboratorHarness.leavesAt(): Long? = database.messageDao().find("m1")!!.expiresAt

    @Test
    fun `un message recu part une duree apres sa reception, relu ou non`() = runHarnessTest(now) { harness ->
        pipeline(harness).ingest(listOf(message()), now)
        pipeline(harness).ingest(listOf(message().copy(deliveredCount = 1)), now + 600_000L)

        assertThat(harness.leavesAt()).isEqualTo(now + 3_600_000L)
    }

    @Test
    fun `l'echeance commune servie ensuite remplace le decompte`() = runHarnessTest(now) { harness ->
        pipeline(harness).ingest(listOf(message()), now)
        pipeline(harness).ingest(listOf(message(endsAt = "2026-12-24T12:40:00Z")), now + 600_000L)

        assertThat(harness.leavesAt()).isEqualTo(Instant.parse("2026-12-24T12:40:00Z").toEpochMilli())
    }

    @Test
    fun `le mien n'a que l'echeance que la passerelle me sert, meme recu`() = runHarnessTest(now) { harness ->
        val received = message(senderId = "me").copy(deliveredToAllAt = "2026-12-24T12:05:00Z")
        pipeline(harness).ingest(listOf(message(senderId = "me")), now)
        pipeline(harness).ingest(listOf(received), now + 600_000L)
        assertThat(harness.leavesAt()).isNull()

        pipeline(harness).ingest(listOf(received.copy(lifetimeEndsAt = "2026-12-24T13:05:00Z")), now + 660_000L)
        assertThat(harness.leavesAt()).isEqualTo(Instant.parse("2026-12-24T13:05:00Z").toEpochMilli())
    }
}
