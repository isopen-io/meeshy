package me.meeshy.sdk.media

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import me.meeshy.sdk.outbox.OutboxDependencyKey
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.outbox.OutboxState
import me.meeshy.sdk.outbox.outboxRow
import me.meeshy.sdk.outbox.stateEnum
import me.meeshy.sdk.outbox.withOwnedOutbox
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #26549 — une coupure pendant l'envoi d'une pièce du Kernel le fait échouer tout de suite, comme sur iPhone : elle ne
 * reste pas en file. Chaque témoin garde une pièce ordinaire à côté, qui, elle, attend le retour du réseau.
 */
@RunWith(RobolectricTestRunner::class)
class HeldUploadGuardTest {

    private val network = InMemoryNetworkMonitor()
    private val settled = mutableListOf<Pair<String, String?>>()

    private fun guard(outbox: OutboxRepository) = HeldUploadGuard(
        outbox = outbox,
        held = { it.cmid.startsWith("kernel") },
        settle = { settled += it.cmid to it.lastError },
    )

    private suspend fun MeeshyDatabase.queueUpload(cmid: String, state: OutboxState = OutboxState.PENDING, lastError: String? = null) =
        outboxDao().upsert(outboxRow(cmid, OutboxKind.UPLOAD_MEDIA, OutboxLanes.MEDIA, state = state, lastError = lastError))

    private suspend fun MeeshyDatabase.queueMessage(
        cmid: String,
        uploads: Set<String>,
        state: OutboxState = OutboxState.PENDING,
        lastError: String? = null,
    ) = outboxDao().upsert(
        outboxRow(
            cmid, OutboxKind.SEND_MESSAGE, OutboxLanes.forMessage("c1"), state = state,
            dependsOn = OutboxDependencyKey.encode(uploads), lastError = lastError,
        ),
    )

    private suspend fun OutboxRepository.failures(): Map<String, String?> =
        observeAll().first().filter { it.stateEnum == OutboxState.EXHAUSTED }.associate { it.cmid to it.lastError }

    private suspend fun OutboxRepository.awaitFailed(cmid: String) {
        observeAll().first { rows -> rows.any { it.cmid == cmid && it.stateEnum == OutboxState.EXHAUSTED } }
    }

    /** Joue [block] pendant que la garde veille. */
    private suspend fun OutboxRepository.watched(block: suspend () -> Unit) = coroutineScope {
        val watching = launch { guard(this@watched).watch(network.isOnline) }
        block()
        watching.cancel()
    }

    @Test
    fun `a cut fails the Kernel piece and its message at once, and an ordinary piece keeps waiting`() = withOwnedOutbox { outbox, db ->
        db.queueUpload("kernel1", OutboxState.INFLIGHT)
        db.queueUpload("photo")
        db.queueUpload("beach")
        db.queueMessage("m1", setOf("kernel1", "photo"))
        db.queueMessage("m2", setOf("beach"))

        outbox.watched {
            network.simulateOffline()
            outbox.awaitFailed("m1")
        }

        assertThat(outbox.failures()).containsExactly("kernel1", MediaOnlineOnly.REASON, "m1", MediaOnlineOnly.REASON)
        assertThat(settled).containsExactly("kernel1" to MediaOnlineOnly.REASON, "m1" to MediaOnlineOnly.REASON).inOrder()
        assertThat(outbox.stateOf("photo")).isEqualTo(OutboxState.PENDING)
        assertThat(outbox.stateOf("m2")).isEqualTo(OutboxState.PENDING)
    }

    @Test
    fun `with the network nothing fails, and a cut that ended before the send costs nothing`() = withOwnedOutbox { outbox, db ->
        outbox.watched {
            network.simulateOffline()
            network.simulateOnline()
            db.queueUpload("kernel1")
            db.queueMessage("m1", setOf("kernel1"))
            delay(1) // la garde a le temps de lire la file
        }

        assertThat(outbox.failures()).isEmpty()
        assertThat(settled).isEmpty()
    }

    @Test
    fun `a message queued just after its piece was cut fails with it`() = withOwnedOutbox { outbox, db ->
        network.simulateOffline()
        outbox.watched {
            db.queueUpload("kernel1")
            outbox.awaitFailed("kernel1")
            db.queueMessage("m1", setOf("kernel1"))
            outbox.awaitFailed("m1")
        }

        assertThat(outbox.failures()["m1"]).isEqualTo(MediaOnlineOnly.REASON)
    }

    @Test
    fun `trying again without a network fails again at once, and with one the message leaves`() = withOwnedOutbox { outbox, db ->
        db.queueUpload("kernel1", OutboxState.EXHAUSTED, MediaOnlineOnly.REASON)
        db.queueMessage("m1", setOf("kernel1"), OutboxState.EXHAUSTED, MediaOnlineOnly.REASON)
        network.simulateOffline()

        outbox.watched {
            outbox.retryByClientMessageId("m1")
            outbox.awaitFailed("m1")
            network.simulateOnline()
            outbox.retryByClientMessageId("m1")
        }

        assertThat(settled).contains("m1" to MediaOnlineOnly.REASON)
        assertThat(outbox.stateOf("kernel1")).isEqualTo(OutboxState.PENDING)
        assertThat(outbox.stateOf("m1")).isEqualTo(OutboxState.PENDING)
    }

    @Test
    fun `after a restart the piece is no longer kept, and its message asks to choose it again`() = withOwnedOutbox { outbox, db ->
        db.queueUpload("kernel1", OutboxState.EXHAUSTED, MediaOnlineOnly.REASON)
        db.queueMessage("m1", setOf("kernel1"), OutboxState.EXHAUSTED, MediaOnlineOnly.REASON)
        db.queueUpload("photo", OutboxState.EXHAUSTED, "Transient delivery failure")
        db.queueMessage("m2", setOf("photo"), OutboxState.EXHAUSTED, "Transient delivery failure")

        guard(outbox).forgetKept()

        assertThat(settled).containsExactly("kernel1" to MediaLoss.REASON, "m1" to MediaLoss.REASON)
        assertThat(outbox.failures()["photo"]).isEqualTo("Transient delivery failure")
        assertThat(outbox.failures()["m2"]).isEqualTo("Transient delivery failure")
    }
}
