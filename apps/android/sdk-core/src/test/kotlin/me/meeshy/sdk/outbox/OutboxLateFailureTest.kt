package me.meeshy.sdk.outbox

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.media.MediaOnlineOnly
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #26580 — une requête coupée peut rendre son échec longtemps après que la personne a touché « Réessayer ». Cet échec est
 * celui d'une ligne qui n'est plus la sienne : il ne touche pas le nouvel essai, qui repart une fois, et une seule.
 */
@RunWith(RobolectricTestRunner::class)
class OutboxLateFailureTest {

    private val failures = listOf(
        SendResult.TransientFailure,
        SendResult.TransportFailure,
        SendResult.PermanentFailure(MediaOnlineOnly.REASON),
        SendResult.Deferred("session-expired"),
    )

    private suspend fun MeeshyDatabase.queueUpload() =
        outboxDao().upsert(outboxRow("piece", OutboxKind.UPLOAD_MEDIA, OutboxLanes.MEDIA))

    private fun drainer(outbox: OutboxRepository, settled: MutableList<String> = mutableListOf(), send: MutationSender) =
        OutboxDrainer(outbox, mapOf(OutboxKind.UPLOAD_MEDIA to send), onExhausted = { settled += it.cmid })

    /** Le réseau se coupe pendant la requête, la garde fait échouer la pièce, et la personne touche « Réessayer ». */
    private suspend fun OutboxRepository.cutThenTryAgain() {
        markExhausted("piece", MediaOnlineOnly.REASON)
        retryByClientMessageId("piece")
    }

    @Test
    fun `the late failure of the old request leaves the new try as it is, whatever it says`() {
        failures.forEach { failure ->
            withOwnedOutbox { outbox, db ->
                db.queueUpload()
                val settled = mutableListOf<String>()

                drainer(outbox, settled) { outbox.cutThenTryAgain(); failure }.drainLane(OutboxLanes.MEDIA)

                val row = outbox.row("piece")!!
                assertWithMessage("$failure").that(row.stateEnum).isEqualTo(OutboxState.PENDING)
                assertWithMessage("$failure").that(row.attempts).isEqualTo(0)
                assertWithMessage("$failure").that(row.lastError).isNull()
                assertWithMessage("$failure").that(row.nextAttemptAt).isNull()
                assertWithMessage("$failure").that(settled).isEmpty()
            }
        }
    }

    @Test
    fun `the late failure of a piece removed meanwhile settles nothing`() {
        failures.forEach { failure ->
            withOwnedOutbox { outbox, db ->
                db.queueUpload()
                val settled = mutableListOf<String>()

                drainer(outbox, settled) { outbox.discard("piece"); failure }.drainLane(OutboxLanes.MEDIA)

                assertWithMessage("$failure").that(outbox.row("piece")).isNull()
                assertWithMessage("$failure").that(settled).isEmpty()
            }
        }
    }

    @Test
    fun `a new try never leaves while the old request still runs, and leaves once after its failure`() = withOwnedOutbox { outbox, db ->
        db.queueUpload()
        var sent = 0
        lateinit var overlapping: OutboxDrainer
        val send = MutationSender {
            sent++
            if (sent > 1) return@MutationSender SendResult.Success
            outbox.cutThenTryAgain()
            overlapping.drainLane(OutboxLanes.MEDIA)
            assertThat(sent).isEqualTo(1)
            SendResult.TransientFailure
        }
        overlapping = drainer(outbox, send = send)

        val report = drainer(outbox, send = send).drainLane(OutboxLanes.MEDIA)
        assertThat(OutboxFlushNext.after(listOf(report), outbox.earliestScheduledAttempt(), now = 0L))
            .isEqualTo(FlushNext.RunAfter(OutboxFlushNext.MIN_DELAY_MS))
        assertThat(overlapping.drainLane(OutboxLanes.MEDIA).delivered).isEqualTo(1)

        assertThat(sent).isEqualTo(2)
        assertThat(outbox.row("piece")).isNull()
    }

    @Test
    fun `an old request that lands after the new try was asked delivers it, and nothing is sent again`() = withOwnedOutbox { outbox, db ->
        db.queueUpload()
        var sent = 0
        val drainer = drainer(outbox) {
            sent++
            outbox.cutThenTryAgain()
            SendResult.SuccessWithId("a1")
        }

        assertThat(drainer.drainLane(OutboxLanes.MEDIA).delivered).isEqualTo(1)
        drainer.drainLane(OutboxLanes.MEDIA)

        assertThat(sent).isEqualTo(1)
        assertThat(outbox.row("piece")).isNull()
    }

    /** [remove] retire la pièce pendant que sa requête dure encore ; rend ce que la requête est devenue et les pièces parties. */
    private fun removedWhileSending(remove: suspend (OutboxRepository) -> Unit) = withOwnedOutbox { outbox, db ->
        db.queueUpload()
        db.outboxDao().upsert(outboxRow("next", OutboxKind.UPLOAD_MEDIA, OutboxLanes.MEDIA, updatedAt = 2_000L))
        db.outboxDao().upsert(outboxRow("message", OutboxKind.SEND_MESSAGE, "message:c1", dependsOn = OutboxDependencyKey.encode(setOf("piece"))))
        val started = CompletableDeferred<Unit>()
        var wasCut = false
        val settled = mutableListOf<String>()
        val drainer = drainer(outbox, settled) { row ->
            if (row.cmid == "next") return@drainer SendResult.SuccessWithId("a2")
            started.complete(Unit)
            try {
                awaitCancellation()
            } finally {
                wasCut = true
            }
        }

        val report = coroutineScope {
            val pass = async { drainer.drainLane(OutboxLanes.MEDIA) }
            started.await()
            remove(outbox)
            pass.await()
        }

        assertThat(wasCut).isTrue()
        assertThat(report).isEqualTo(DrainReport(delivered = 1, exhausted = 0, stoppedOnTransientFailure = false))
        assertThat(outbox.row("piece")).isNull()
        assertThat(settled).isEmpty()
    }

    @Test
    fun `removing the failed bubble stops the request of its piece, and the pieces behind it leave`() =
        removedWhileSending { it.clearSendMessageRow("message") }

    @Test
    fun `a piece taken off while it leaves stops leaving`() = removedWhileSending { it.discard("piece") }

    @Test
    fun `a piece removed before its request began never leaves`() = withOwnedOutbox { outbox, db ->
        db.queueUpload()
        outbox.discard("piece")
        assertThat(outbox.uploading("piece") { "sent" }).isNull()
    }
}
