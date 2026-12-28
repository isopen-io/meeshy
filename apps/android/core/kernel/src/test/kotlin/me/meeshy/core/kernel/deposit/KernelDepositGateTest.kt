package me.meeshy.core.kernel.deposit

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelDepositStatus
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.core.kernel.vault.KernelIncoming
import org.junit.Test

/** La porte (#25158, § 9.1) : sans code quand TOUT concorde, un témoin par raison de demander le code. */
class KernelDepositGateTest {
    private val image = ByteArray(32) { 1 }
    private val video = ByteArray(32) { 2 }
    private val vault = KernelDepositVault("0123456789abcdef01234567", 3)
    private val pin = KernelDepositPin().pinning(vault, mapOf("IMAGE" to KernelBase64Url.encode(image), "VIDEO" to KernelBase64Url.encode(video)))
    private val deposit = KernelDepositStatus(
        available = true, requiresCode = false, settingVersion = 0, unconverted = 0,
        folders = listOf(KernelDepositStatus.Folder("IMAGE", KernelDepositKeyScope.keyId(image)), KernelDepositStatus.Folder("VIDEO", KernelDepositKeyScope.keyId(video))),
    )
    private val status = KernelStatus(KernelStatus.State.ACTIVE, vaultId = vault.vaultId, epoch = vault.epoch, ready = true, deposit = deposit)
    private val lot = KernelDepositLot(setOf("IMAGE", "VIDEO"))

    private fun decide(status: KernelStatus? = this.status, pin: KernelDepositPin = this.pin, lot: KernelDepositLot = this.lot) =
        KernelDepositGate.decide(status, pin, lot, NOW)

    private fun code(reason: KernelCodeReason) = KernelDepositDecision.Code(reason)

    @Test
    fun `tout concorde - le lot se garde sans code`() {
        assertThat(decide()).isEqualTo(KernelDepositDecision.Deposit(pin))
    }

    @Test
    fun `un element commence avec le code finit avec le code, avant toute autre question`() {
        assertThat(decide(status = null, lot = lot.copy(startedWithCode = true))).isEqualTo(code(KernelCodeReason.STARTED_WITH_CODE))
    }

    @Test
    fun `le reglage retenu suffit, sans lire l'etat, le reglage servi suffit aussi`() {
        assertThat(decide(status = null, pin = pin.requiringCode())).isEqualTo(code(KernelCodeReason.CODE_REQUIRED))
        assertThat(decide(pin = pin.requiringCode())).isEqualTo(code(KernelCodeReason.CODE_REQUIRED))
        assertThat(decide(status.copy(deposit = deposit.copy(requiresCode = true)))).isEqualTo(code(KernelCodeReason.CODE_REQUIRED))
    }

    @Test
    fun `un seul dossier sans cle prouvee envoie tout le lot au code`() {
        assertThat(decide(status = null, pin = KernelDepositPin())).isEqualTo(code(KernelCodeReason.NO_PINNED_KEY))
        assertThat(decide(lot = KernelDepositLot(setOf("IMAGE", "KEPT")))).isEqualTo(code(KernelCodeReason.NO_PINNED_KEY))
        assertThat(decide(pin = pin.copy(keys = pin.keys + ("VIDEO" to "abime")))).isEqualTo(code(KernelCodeReason.NO_PINNED_KEY))
        assertThat(decide(pin = pin.copy(vaultId = ""))).isEqualTo(code(KernelCodeReason.NO_PINNED_KEY))
    }

    @Test
    fun `un etat illisible, une passerelle ancienne et la fonction fermee demandent le code`() {
        assertThat(decide(status = null)).isEqualTo(code(KernelCodeReason.NO_STATUS))
        assertThat(decide(status.copy(deposit = null))).isEqualTo(code(KernelCodeReason.NOT_SERVED))
        assertThat(decide(status.copy(deposit = deposit.copy(available = false)))).isEqualTo(code(KernelCodeReason.NOT_SERVED))
    }

    @Test
    fun `un coffre absent, detruit ou pas pret demande le code`() {
        assertThat(decide(status.copy(state = KernelStatus.State.NO_VAULT))).isEqualTo(code(KernelCodeReason.NOT_ACTIVE))
        assertThat(decide(status.copy(state = KernelStatus.State.DESTROYED))).isEqualTo(code(KernelCodeReason.NOT_ACTIVE))
        assertThat(decide(status.copy(ready = false))).isEqualTo(code(KernelCodeReason.NOT_ACTIVE))
    }

    @Test
    fun `une pause en cours demande le code, une pause finie n'arrete rien`() {
        assertThat(decide(status.copy(lockedUntil = "2027-01-15T08:00:01Z"))).isEqualTo(code(KernelCodeReason.PAUSED))
        assertThat(decide(status.copy(lockedUntil = "2027-01-15T07:59:59Z"))).isEqualTo(KernelDepositDecision.Deposit(pin))
    }

    @Test
    fun `un autre coffre, une autre epoque ou une autre cle demandent le code`() {
        assertThat(decide(status.copy(vaultId = "f".repeat(24)))).isEqualTo(code(KernelCodeReason.OTHER_VAULT))
        assertThat(decide(status.copy(epoch = 4))).isEqualTo(code(KernelCodeReason.OTHER_VAULT))
        assertThat(decide(status.copy(deposit = deposit.copy(folders = deposit.folders.take(1))))).isEqualTo(code(KernelCodeReason.OTHER_KEY))
        val swapped = listOf(deposit.folders[0], KernelDepositStatus.Folder("VIDEO", "autre"))
        assertThat(decide(status.copy(deposit = deposit.copy(folders = swapped)))).isEqualTo(code(KernelCodeReason.OTHER_KEY))
        assertThat(decide(status.copy(deposit = deposit.copy(folders = swapped)), lot = KernelDepositLot(setOf("IMAGE")))).isEqualTo(KernelDepositDecision.Deposit(pin))
    }

    @Test
    fun `le lot se lit de ses elements`() {
        val items = listOf(KernelCategory.IMAGE, KernelCategory.IMAGE, KernelCategory.AUDIO).map { KernelIncoming(KernelPlainSource.of(byteArrayOf(1)), "n", "m", it) }
        assertThat(KernelDepositLot.of(items)).isEqualTo(KernelDepositLot(setOf("IMAGE", "AUDIO")))
        items[2].provenance = KernelProvenance.Session
        assertThat(KernelDepositLot.of(items).startedWithCode).isTrue()
    }

    private companion object {
        /** 2027-01-15T08:00:00Z. */
        const val NOW = 1_800_000_000_000L
    }
}
