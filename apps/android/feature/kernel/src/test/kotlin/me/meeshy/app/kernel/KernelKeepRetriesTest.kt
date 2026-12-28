package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.deposit.KernelDepositBox
import me.meeshy.core.kernel.deposit.KernelDepositPin
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelDepositStarted
import me.meeshy.core.kernel.service.KernelDepositingServiceProviding
import me.meeshy.core.kernel.service.KernelSealedDeposit
import me.meeshy.core.kernel.service.KernelService
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelDepositor
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.feedback.FeedbackToastEnd
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import org.junit.After
import org.junit.Test

/**
 * Audit #24653 de la garde : ce qu'une garde arrêtée laisse a UN détenteur, qui le rend tout entier — à l'essai suivant, ou
 * en effaçant ses clés ; et une validation sans réponse se dit un doute, jamais un échec.
 */
class KernelKeepRetriesTest {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val image = KernelDepositBox.generate().publicKey
    private val pins = memoryPins().also { it.of("me").update { KernelDepositPin(VAULT, 1, mapOf("IMAGE" to KernelBase64Url.encode(image))) } }
    private val account = FakeKeepAccount()
    private val gateway = Gateway()
    private val center = FeedbackToastCenter()

    @After
    fun tearDown() = appScope.cancel()

    private class Gateway : KernelDepositingServiceProviding {
        val calls = CopyOnWriteArrayList<String>()
        @Volatile var startError: Exception? = null
        @Volatile var commitError: Exception? = null
        @Volatile var abandonError: Exception? = null
        @Volatile var hold: CompletableDeferred<Unit>? = null
        val startedIds = CopyOnWriteArrayList<String>()

        override suspend fun startDeposit(deposit: KernelSealedDeposit): KernelDepositStarted {
            calls += "C"
            startedIds += deposit.clientItemId
            hold?.await()
            startError?.let { throw it }
            return KernelDepositStarted(deposit.clientItemId, "jeton")
        }

        override suspend fun uploadDepositPart(itemId: String, index: Int, bytes: ByteArray, token: String) {
            calls += "D"
        }

        override suspend fun commitDeposit(itemId: String, token: String) {
            calls += "E"
            commitError?.let { throw it }
        }

        override suspend fun abandonDeposit(itemId: String, token: String) {
            calls += "F"
            abandonError?.let { throw it }
        }
    }

    /** Le vrai présentateur, sans les mots : ce qu'il montre porte le nom de ce qui a échoué. */
    private class ToastAnnouncer(private val center: FeedbackToastCenter) : KernelKeepAnnouncing {
        private var offered: Long? = null

        override fun adding() = Unit

        override fun kept(items: List<KernelIncoming>, withoutCode: Boolean) = Unit

        override fun stopped(problem: KernelProblem?, kept: Int, total: Int, failed: List<String>, forget: () -> Unit, retry: () -> Unit) {
            center.show(failed.joinToString(), FeedbackToastKind.ERROR, onTap = retry, onEnd = { if (it == FeedbackToastEnd.DISMISSED) forget() })
            offered = center.current.value?.id
        }

        override fun maybeKept(kept: Int, total: Int, doubtful: List<String>, forget: () -> Unit, retry: () -> Unit) =
            stopped(null, kept, total, doubtful, forget, retry)

        override fun unconfirmed() = Unit

        override fun refused(reason: KernelKeepRefusal, name: String?, forget: () -> Unit, retry: () -> Unit) = Unit

        override fun retryWithdrawn() {
            offered?.let(center::dismiss)
            offered = null
        }
    }

    private inner class Rig(announcer: KernelKeepAnnouncing) {
        private val depositor = KernelDepositor(gateway)
        val retries = KernelKeepRetries(depositor, pins, account, announcer, appScope)
        val deposits = KernelBackgroundDeposit(
            depositor, pins, account, announcer, retries, KernelBackgroundKeep(account, announcer, retries, SilentStateEvents, StillForeground, appScope), appScope,
        )
        val retried = CopyOnWriteArrayList<String>()

        fun deposit(vararg items: KernelIncoming) =
            deposits.deposit(items.toList(), "me", pins.of("me").read(), { rest -> retried += rest.map { it.name } }, {})
    }

    private suspend fun until(condition: suspend () -> Boolean) = withTimeout(5_000) { while (!condition()) delay(2) }

    @Test
    fun `le toast retire ou ferme efface la cle et les octets du lot`() = runBlocking<Unit> {
        gateway.startError = IOException()
        val announcer = ToastAnnouncer(center)
        val rig = Rig(announcer)
        for (end in listOf(announcer::retryWithdrawn, { center.dismiss(center.current.value!!.id) }, center::clear)) {
            val item = keptMedia("${gateway.calls.size}.jpg")
            rig.deposit(item)
            until { center.current.value != null }

            end()

            assertThat(item.isReleased).isTrue()
            assertThat(item.source).isNull()
        }
        assertThat(rig.retried).isEmpty()
    }

    @Test
    fun `deux gardes en panne - un seul toucher reprend les deux lots`() = runBlocking<Unit> {
        gateway.startError = IOException()
        val rig = Rig(ToastAnnouncer(center))
        val first = keptMedia("a.jpg")
        rig.deposit(first)
        until { center.current.value?.message == "a.jpg" }
        rig.deposit(keptMedia("b.jpg"))
        until { center.current.value?.message == "b.jpg" }

        assertThat(first.isReleased).isFalse()
        center.tap(center.current.value!!.id)

        assertThat(rig.retried).containsExactly("a.jpg", "b.jpg").inOrder()
    }

    @Test
    fun `une validation sans reponse est un doute, que le nouvel essai leve avec le meme element`() = runBlocking<Unit> {
        gateway.commitError = IOException()
        val announcer = RecordingAnnouncer()
        val rig = Rig(announcer)
        val item = keptMedia("a.jpg")
        rig.deposit(item, keptMedia("b.jpg"))
        until { announcer.anything }

        assertThat(gateway.calls).containsExactly("C", "D", "E").inOrder()
        assertThat(announcer.stops).isEmpty()
        assertThat(announcer.doubts.single().doubtful).containsExactly("a.jpg")
        assertThat(item.mayBeKept).isTrue()
        gateway.commitError = null
        announcer.doubts.single().retry()
        assertThat(rig.retried).containsExactly("a.jpg", "b.jpg").inOrder()
        rig.deposit(item)
        until { announcer.kept.isNotEmpty() }
        assertThat(item.mayBeKept).isFalse()
    }

    @Test
    fun `une piece peut-etre gardee, redemandee, repart sous le meme element`() = runBlocking<Unit> {
        gateway.commitError = IOException()
        val announcer = RecordingAnnouncer()
        val rig = Rig(announcer)
        val doubtful = keptMedia("a.jpg")
        rig.deposit(doubtful)
        until { announcer.doubts.size == 1 }
        gateway.commitError = null
        val copy = keptMedia("a.jpg")

        rig.deposit(copy)

        until { announcer.kept.size == 1 }
        assertThat(announcer.kept.single()).containsExactly(doubtful)
        assertThat(gateway.startedIds.toSet()).containsExactly(doubtful.clientItemId)
        assertThat(copy.isReleased).isTrue()
        assertThat(announcer.withdrawals.get()).isEqualTo(1)
        announcer.doubts.single().retry()
        assertThat(rig.retried).isEmpty()
    }

    @Test
    fun `un doute ecarte parce que la meme piece part deja se retire, ou se dit`() = runBlocking<Unit> {
        val announcer = RecordingAnnouncer()
        val rig = Rig(announcer)
        gateway.commitError = IOException()
        val doubts = listOf(keptMedia("a.jpg"), keptMedia("a.jpg")).onEachIndexed { rank, doubtful ->
            rig.deposit(doubtful)
            until { announcer.doubts.size == rank + 1 }
            announcer.doubts.last().retry()
        }
        gateway.hold = CompletableDeferred()
        rig.deposit(keptMedia("a.jpg"))
        until { gateway.startedIds.size == 3 }

        rig.deposit(doubts[0])
        until { "F" in gateway.calls }
        delay(50)
        assertThat(announcer.unconfirmed.get()).isEqualTo(0)

        gateway.abandonError = IOException()
        rig.deposit(doubts[1])
        until { announcer.unconfirmed.get() == 1 }
        assertThat(doubts.all { it.isReleased }).isTrue()
    }

    @Test
    fun `une validation refusee par ecrit n'est pas un doute`() = runBlocking<Unit> {
        gateway.commitError = KernelServiceError.VaultFull
        val announcer = RecordingAnnouncer()
        Rig(announcer).deposit(keptMedia("a.jpg"))
        until { announcer.anything }

        assertThat(announcer.stops.single().problem).isEqualTo(KernelProblem.FULL)
        assertThat(announcer.doubts).isEmpty()
    }

    @Test
    fun `renoncer a un doute le dit, sauf si la passerelle confirme le retrait`() = runBlocking<Unit> {
        gateway.commitError = IOException()
        val announcer = RecordingAnnouncer()
        val rig = Rig(announcer)
        rig.deposit(keptMedia("a.jpg"))
        until { announcer.doubts.size == 1 }
        announcer.doubts[0].forget()
        until { "F" in gateway.calls }
        delay(50)
        assertThat(announcer.unconfirmed.get()).isEqualTo(0)

        gateway.abandonError = IOException()
        rig.deposit(keptMedia("b.jpg"))
        until { announcer.doubts.size == 2 }
        announcer.doubts[1].forget()
        until { announcer.unconfirmed.get() == 1 }
    }

    @Test
    fun `la feuille fermee sur un doute le redit au lieu de l'oublier`() = runBlocking<Unit> {
        gateway.commitError = IOException()
        val announcer = RecordingAnnouncer()
        val rig = Rig(announcer)
        val doubtful = keptMedia("a.jpg")
        rig.deposit(doubtful)
        until { announcer.doubts.size == 1 }
        announcer.doubts.single().retry()

        rig.retries.giveBack(listOf(doubtful), "me") {}
        val sure = keptMedia("b.jpg").also { rig.retries.giveBack(listOf(it), "me") {} }

        assertThat(announcer.doubts).hasSize(2)
        assertThat(doubtful.isReleased).isFalse()
        assertThat(sure.isReleased).isTrue()
    }

    @Test
    fun `le compte qui sort efface ce qui attendait, sans un mot ni un appel sous l'autre compte`() = runBlocking<Unit> {
        gateway.commitError = IOException()
        val announcer = RecordingAnnouncer()
        val rig = Rig(announcer)
        val item = keptMedia("a.jpg")
        rig.deposit(item)
        until { announcer.doubts.isNotEmpty() }
        gateway.calls.clear()

        account.state.value = "elle"

        until { item.isReleased }
        announcer.doubts.single().retry()
        announcer.doubts.single().forget()
        delay(50)
        assertThat(rig.retried).isEmpty()
        assertThat(gateway.calls).isEmpty()
        assertThat(announcer.unconfirmed.get()).isEqualTo(0)
    }

    @Test
    fun `un lot enregistre apres la bascule ne part pas sous l'autre compte`() = runBlocking<Unit> {
        val rig = Rig(RecordingAnnouncer())
        account.state.value = "elle"
        val item = keptMedia("a.jpg")

        rig.deposit(item)

        delay(100)
        assertThat(gateway.calls).isEmpty()
        assertThat(item.isReleased).isTrue()
    }

    @Test
    fun `une garde sous le code dont la validation se perd est un doute aussi`() = runBlocking<Unit> {
        val served = KeepGateway()
        val losing = object : KernelServiceProviding by served {
            override suspend fun createItem(clientItemId: String, category: KernelCategory, encryptedManifest: String, wrappedDek: String, cipherSize: Long, partCount: Int, session: String) =
                KernelService.CreatedItem(clientItemId, isCommitted = false)

            override suspend fun commitItem(itemId: String, session: String) = throw IOException()
        }
        val parts = KeepParts(losing, appScope)
        val vault = KernelVault(losing, HostOpaque(), appScope, isPanel = false)
        assertThat(vault.create(KEEP_CODE)).isEqualTo(KernelCreateOutcome.CREATED)

        parts.background.keep(listOf(keptMedia("a.jpg")), from = 0, vault = vault, owner = "me") {}.join()

        assertThat(parts.announcer.stops).isEmpty()
        assertThat(parts.announcer.doubts.single().doubtful).containsExactly("a.jpg")
    }
}

private const val VAULT = "0123456789abcdef01234567"
