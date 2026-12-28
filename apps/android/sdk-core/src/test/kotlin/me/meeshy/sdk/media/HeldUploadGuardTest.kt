package me.meeshy.sdk.media

import com.google.common.truth.Truth.assertThat
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Runnable
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import me.meeshy.sdk.outbox.OutboxDependencyKey
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxOutcome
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

    /** Chaque dénouement que la garde a rendu, avec sa raison : ce que la bulle dit. */
    private val settled = MutableStateFlow<List<Pair<String, String?>>>(emptyList())

    private fun guard(outbox: OutboxRepository) = HeldUploadGuard(
        outbox = outbox,
        held = { it.cmid.startsWith("kernel") },
        settle = { row -> settled.update { it + (row.cmid to row.lastError) } },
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

    /** Le dénouement vient après l'état de la ligne : l'attendre, lui, c'est attendre que la garde ait fini avec elle. */
    private suspend fun awaitSettled(cmid: String) {
        settled.first { seen -> seen.any { (failed, _) -> failed == cmid } }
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
            awaitSettled("m1")
        }

        assertThat(outbox.failures()).containsExactly("kernel1", MediaOnlineOnly.REASON, "m1", MediaOnlineOnly.REASON)
        assertThat(settled.value).containsExactly("kernel1" to MediaOnlineOnly.REASON, "m1" to MediaOnlineOnly.REASON).inOrder()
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
        assertThat(settled.value).isEmpty()
    }

    @Test
    fun `a message queued just after its piece was cut fails with it`() = withOwnedOutbox { outbox, db ->
        network.simulateOffline()
        outbox.watched {
            db.queueUpload("kernel1")
            awaitSettled("kernel1")
            db.queueMessage("m1", setOf("kernel1"))
            awaitSettled("m1")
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
            awaitSettled("m1")
            network.simulateOnline()
            outbox.retryByClientMessageId("m1")
        }

        assertThat(settled.value).contains("m1" to MediaOnlineOnly.REASON)
        assertThat(outbox.stateOf("kernel1")).isEqualTo(OutboxState.PENDING)
        assertThat(outbox.stateOf("m1")).isEqualTo(OutboxState.PENDING)
    }

    /** Le fil principal, occupé à redessiner la bulle : ce qu'il a demandé est fait bien avant qu'il ne reprenne. */
    private object BusyCaller : CoroutineDispatcher() {
        override fun dispatch(context: CoroutineContext, block: Runnable) =
            Dispatchers.IO.dispatch(context) {
                Thread.sleep(5)
                block.run()
            }
    }

    @Test
    fun `a new try without a network keeps its reason, however late its caller comes back`() = withOwnedOutbox { outbox, db ->
        db.queueUpload("kernel1")
        db.queueMessage("m1", setOf("kernel1"))

        outbox.watched {
            network.simulateOffline()
            awaitSettled("m1")
            settled.value = emptyList()
            withContext(BusyCaller) { outbox.retryByClientMessageId("m1") }
            awaitSettled("m1")
        }

        assertThat(settled.value).containsExactly("kernel1" to MediaOnlineOnly.REASON, "m1" to MediaOnlineOnly.REASON).inOrder()
        assertThat(outbox.failures()).containsExactly("kernel1", MediaOnlineOnly.REASON, "m1", MediaOnlineOnly.REASON)
        assertThat(outbox.outcomeFor("m1").first()).isEqualTo(OutboxOutcome.Exhausted("m1", MediaOnlineOnly.REASON))
    }

    @Test
    fun `after a restart the piece is no longer kept, and its message asks to choose it again`() = withOwnedOutbox { outbox, db ->
        db.queueUpload("kernel1", OutboxState.EXHAUSTED, MediaOnlineOnly.REASON)
        db.queueMessage("m1", setOf("kernel1"), OutboxState.EXHAUSTED, MediaOnlineOnly.REASON)
        db.queueUpload("photo", OutboxState.EXHAUSTED, "Transient delivery failure")
        db.queueMessage("m2", setOf("photo"), OutboxState.EXHAUSTED, "Transient delivery failure")

        guard(outbox).forgetKept()

        assertThat(settled.value).containsExactly("kernel1" to MediaLoss.REASON, "m1" to MediaLoss.REASON)
        assertThat(outbox.failures()["photo"]).isEqualTo("Transient delivery failure")
        assertThat(outbox.failures()["m2"]).isEqualTo("Transient delivery failure")
    }

    @Test
    fun `a piece the server never took is forgotten the same way at the restart (#26580)`() = withOwnedOutbox { outbox, db ->
        db.queueUpload("kernel1", OutboxState.EXHAUSTED, MediaServerUnavailable.REASON)
        db.queueMessage("m1", setOf("kernel1"), OutboxState.EXHAUSTED, MediaServerUnavailable.REASON)

        guard(outbox).forgetKept()

        assertThat(settled.value).containsExactly("kernel1" to MediaLoss.REASON, "m1" to MediaLoss.REASON)
    }

    @Test
    fun `a cut reaches the message still waiting behind a piece the server never took`() = withOwnedOutbox { outbox, db ->
        db.queueUpload("kernel1", OutboxState.EXHAUSTED, MediaServerUnavailable.REASON)
        db.queueMessage("m1", setOf("kernel1"))
        network.simulateOffline()

        outbox.watched { awaitSettled("m1") }

        assertThat(outbox.failures()).containsExactly("kernel1", MediaServerUnavailable.REASON, "m1", MediaOnlineOnly.REASON)
    }
}
