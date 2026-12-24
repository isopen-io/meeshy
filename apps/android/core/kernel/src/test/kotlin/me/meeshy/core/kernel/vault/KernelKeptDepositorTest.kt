package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.deposit.KernelDepositLot
import me.meeshy.core.kernel.deposit.KernelOwedWithdrawal
import me.meeshy.core.kernel.kept.KernelKeptComposition
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.kept.keptMessage
import me.meeshy.core.kernel.service.KernelService
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.CODE
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.NOW
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.founded
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.whenOpened
import org.junit.Test

/** Garder un message sans code (#25158, § 8), et le retirer quand on y a renoncé trop tard. */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelKeptDepositorTest {

    private class Rig(val gateway: KernelWireGateway, val device: KernelDepositDevice, val depositor: KernelKeptDepositor) {
        suspend fun keep(draft: KernelKeptDraft, account: String = "me", recheck: suspend () -> KernelKeptRefusal? = { null }) =
            depositor.keep(draft, account, device.pins.read(), recheck = recheck)
        val owed get() = device.pins.read().withdrawals
    }

    private fun draft(): KernelKeptDraft = (KernelKeptDraft.compose(keptMessage(), emptyList(), "me", NOW) as KernelKeptComposition.Ready).draft

    /** Le dossier des messages gardés a sa clé, l'appareil l'a prouvée, et le Kernel est refermé. */
    private suspend fun TestScope.closed(): Rig {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)
        val vault = device.opened()
        vault.kept.prepare()
        advanceUntilIdle()
        vault.leave().join()
        gateway.tape.clear()
        val depositor = KernelDepositor(KernelService(gateway), { NOW }, UnconfinedTestDispatcher(testScheduler))
        return Rig(gateway, device, KernelKeptDepositor(depositor, device.pins))
    }

    private suspend fun KernelVault.messages(): List<KernelKeptEntry> {
        kept.reload(listOf("fr"))
        return kept.state.value.entries
    }

    @Test
    fun `un message se garde Kernel ferme, et se relit avec le code sur un autre appareil`() = runTest {
        val rig = closed()

        assertThat(rig.keep(draft())).isEqualTo(KernelKeepOutcome.Kept("it0"))

        assertThat(rig.gateway.tape.map { it.substringBefore(" {") }).containsExactly(
            "POST me/kernel/deposits", "PUT me/kernel/deposits/it0/parts/0 jeton <octets>", "POST me/kernel/deposits/it0/commit jeton",
        ).inOrder()
        val other = KernelDepositDevice(this, rig.gateway).vault().also { it.refresh(); it.unlock(CODE) }
        val entry = other.messages().single()
        assertThat(entry.summary).isInstanceOf(KernelKeptSummary.Message::class.java)
        assertThat(other.kept.open(entry)).isInstanceOf(KernelKeptOpening.Opened::class.java)
    }

    @Test
    fun `un message supprime pendant l'envoi ne se garde pas, et rien n'en reste`() = runTest {
        val rig = closed()

        assertThat(rig.keep(draft()) { KernelKeptRefusal.GONE }).isEqualTo(KernelKeepOutcome.Refused(KernelKeptRefusal.GONE))

        assertThat(rig.gateway.items).isEmpty()
        assertThat(rig.gateway.tape.none { it.contains("commit") }).isTrue()
        assertThat(rig.owed).isEmpty()
    }

    @Test
    fun `garde sans le savoir puis supprime - un retrait est du, et l'ouverture suivante le fait avant de lister`() = runTest {
        val rig = closed()
        val draft = draft()
        rig.gateway.commitAnswersToDrop = 1
        assertThat(rig.keep(draft)).isInstanceOf(KernelKeepOutcome.Failed::class.java)

        assertThat(rig.keep(draft) { KernelKeptRefusal.GONE }).isEqualTo(KernelKeepOutcome.Refused(KernelKeptRefusal.GONE))
        assertThat(rig.owed).containsExactly(KernelOwedWithdrawal(draft.clientItemId, "it0"))
        rig.gateway.tape.clear()

        val vault = rig.device.opened()

        assertThat(rig.gateway.items).isEmpty()
        assertThat(rig.owed).isEmpty()
        assertThat(vault.messages()).isEmpty()
        assertThat(rig.gateway.tape.count { it == "DELETE me/kernel/items/it0 session" }).isEqualTo(1)
        val listed = rig.gateway.tape.indexOfFirst { it.startsWith("GET me/kernel/items") && "KEPT" in it }
        assertThat(rig.gateway.tape.indexOf("DELETE me/kernel/items/it0 session")).isLessThan(listed)
    }

    @Test
    fun `supprime pendant la validation sans reponse - le retrait du se note aussitot`() = runTest {
        val rig = closed()
        var isGone = false
        rig.gateway.commitAnswersToDrop = 1

        val outcome = rig.keep(draft()) { (if (isGone) KernelKeptRefusal.GONE else null).also { isGone = true } }

        assertThat(outcome).isEqualTo(KernelKeepOutcome.Refused(KernelKeptRefusal.GONE))
        assertThat(rig.owed.map { it.id }).containsExactly("it0")
    }

    @Test
    fun `renoncer apres une validation sans reponse laisse un retrait du`() = runTest {
        val rig = closed()
        val draft = draft()
        rig.gateway.commitAnswersToDrop = 1
        rig.keep(draft)

        assertThat(rig.depositor.abandon(draft)).isEqualTo(KernelKeepOutcome.Unconfirmed)

        assertThat(rig.owed.map { it.id }).containsExactly("it0")
        assertThat(draft.body).isNull()
    }

    @Test
    fun `renoncer avant la validation retire l'ajout, sans rien devoir`() = runTest {
        val rig = closed()
        val draft = draft()
        rig.gateway.uploadsToDrop = 1
        rig.keep(draft)

        assertThat(rig.depositor.abandon(draft)).isEqualTo(KernelKeepOutcome.Abandoned)

        assertThat(rig.gateway.items).isEmpty()
        assertThat(rig.owed).isEmpty()
    }

    @Test
    fun `un essai qui finit par garder ne doit plus rien`() = runTest {
        val rig = closed()
        val draft = draft()
        rig.gateway.commitAnswersToDrop = 1
        rig.keep(draft)

        assertThat(rig.keep(draft)).isEqualTo(KernelKeepOutcome.Kept("it0"))
        assertThat(rig.keep(draft)).isEqualTo(KernelKeepOutcome.Kept("it0"))
        assertThat(rig.owed).isEmpty()
        assertThat(rig.gateway.items).hasSize(1)
    }

    @Test
    fun `un refus mene au code avec le meme brouillon, aucune enveloppe vide ne s'ouvre`() = runTest {
        val rig = closed()
        val draft = draft()
        rig.gateway.refusals["me/kernel/deposits/it0/commit"] = 403 to "KERNEL_DEPOSIT_CODE_REQUIRED"

        assertThat(rig.keep(draft)).isEqualTo(KernelKeepOutcome.CodeNeeded)
        assertThat(rig.device.pins.read().setting.requiresCode).isTrue()

        val vault = rig.device.vault().also { it.refresh(); it.unlock(CODE) }
        assertThat(vault.kept.keep(draft, "me") { null }).isInstanceOf(KernelKeepOutcome.Kept::class.java)
        val row = rig.gateway.items.single()
        assertThat(row.state).isEqualTo("COMMITTED")
        assertThat(vault.kept.open(vault.messages().single())).isInstanceOf(KernelKeptOpening.Opened::class.java)
        assertThat(KernelDepositLot.of(draft).startedWithCode).isTrue()
    }

    @Test
    fun `deja garde sans code, le code le retrouve sans le renvoyer`() = runTest {
        val rig = closed()
        val draft = draft()
        rig.gateway.commitAnswersToDrop = 1
        rig.keep(draft)

        val vault = rig.device.vault().also { it.refresh(); it.unlock(CODE) }
        assertThat(vault.kept.keep(draft, "me") { null }).isEqualTo(KernelKeepOutcome.Kept("it0"))

        assertThat(rig.gateway.items.single().state).isEqualTo("DEPOSITED")
        assertThat(vault.messages()).hasSize(1)
    }

    @Test
    fun `le brouillon d'un autre compte se refuse, rien ne part`() = runTest {
        val rig = closed()
        assertThat(rig.keep(draft(), account = "elle")).isEqualTo(KernelKeepOutcome.Refused(KernelKeptRefusal.GONE))
        assertThat(rig.gateway.tape).isEmpty()
    }

    @Test
    fun `un retrait du survit a l'effacement des cles, et un element deja absent le solde`() = runTest {
        val rig = closed()
        rig.device.pins.update { it.owing(KernelOwedWithdrawal("c", "disparu")).withoutKeys() }
        assertThat(rig.owed).hasSize(1)

        rig.device.opened()

        assertThat(rig.owed).isEmpty()
    }

    @Test
    fun `reglage active, la feuille d'ajout ne retire rien, l'etagere le fait`() = runTest {
        val rig = closed()
        rig.gateway.deposits!!.requiresCode = true
        rig.device.pins.update { it.requiringCode().owing(KernelOwedWithdrawal("c", "it9")) }

        rig.device.opened(isPanel = false).leave().join()
        assertThat(rig.gateway.tape.none { it.startsWith("DELETE") }).isTrue()

        rig.device.opened()
        assertThat(rig.gateway.tape.count { it == "DELETE me/kernel/items/it9 session" }).isEqualTo(1)
    }

    @Test
    fun `une feuille qui reduit ses cles aussitot retire quand meme`() = runTest {
        val rig = closed()
        rig.device.pins.update { it.owing(KernelOwedWithdrawal("c", "it9")) }

        rig.device.vault(isPanel = false).whenOpened(this, rig.gateway) { it.narrowKeys(emptySet()) }

        assertThat(rig.owed).isEmpty()
    }

    @Test
    fun `la phrase du code une seule fois ne se dit que si cette ouverture posera la cle`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)
        val fresh = device.vault(isPanel = false).also { it.refresh() }
        assertThat(fresh.deposits.asksForTheLastTime(setOf("IMAGE"))).isTrue()
        fresh.unlock(CODE)
        advanceUntilIdle()
        assertThat(fresh.deposits.asksForTheLastTime(setOf("IMAGE"))).isFalse()

        device.pins.update { it.withoutKeys().requiringCode() }
        assertThat(fresh.deposits.asksForTheLastTime(setOf("IMAGE"))).isFalse()

        val ancient = KernelDepositDevice(this, founded(this, serving = false)).vault().also { it.refresh() }
        assertThat(ancient.deposits.asksForTheLastTime(setOf("IMAGE"))).isFalse()
    }
}
