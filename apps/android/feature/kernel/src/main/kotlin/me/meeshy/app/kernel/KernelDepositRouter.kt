package me.meeshy.app.kernel

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.core.kernel.deposit.KernelCodeReason
import me.meeshy.core.kernel.deposit.KernelDepositDecision
import me.meeshy.core.kernel.deposit.KernelDepositGate
import me.meeshy.core.kernel.deposit.KernelDepositLot
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelStatus

/**
 * Fournit à [KernelDepositGate] l'état du Kernel qu'elle juge (#25158, § 9.1) : celui en mémoire s'il a moins de 30 secondes
 * et qu'aucun `kernel:state` ne l'a démenti, sinon relu. Un compte ne lit jamais l'état d'un autre.
 */
@Singleton
class KernelDepositRouter @Inject constructor(
    private val service: KernelServiceProviding,
    private val pins: KernelDepositPins,
    private val stateEvents: KernelStateEvents,
    private val clock: KernelClock,
    @KernelAppScope private val appScope: CoroutineScope,
) {
    private class Reading(val owner: String, val status: KernelStatus, val at: Long, val version: Int)

    @Volatile
    private var last: Reading? = null

    @Volatile
    private var version = 0

    init {
        appScope.launch { stateEvents.events.collect { version++ } }
    }

    /**
     * Un refus tiré de l'état en MÉMOIRE se vérifie avant de demander le code : la clé d'un dossier vient peut-être d'y être
     * posée. Un refus que l'appareil prononce seul ne demande rien à la passerelle.
     */
    suspend fun decide(owner: String, lot: KernelDepositLot): KernelDepositDecision {
        val alone = judge(owner, status = null, lot)
        if (alone != KernelDepositDecision.Code(KernelCodeReason.NO_STATUS)) return alone
        fresh(owner)?.let { status -> judge(owner, status, lot).takeIf { it is KernelDepositDecision.Deposit }?.let { return it } }
        val read = withTimeoutOrNull(READ_TIMEOUT_MS) {
            try {
                read(owner)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
        }
        return judge(owner, read ?: last?.takeIf { it.owner == owner }?.status, lot)
    }

    /** Relit l'état ; lever, c'est ne rien savoir de neuf. Une épingle posée pendant la lecture ne se juge pas sur elle. */
    suspend fun read(owner: String): KernelStatus {
        val asked = version
        val store = pins.of(owner)
        val before = store.read()
        val status = service.status()
        last = Reading(owner, status, clock.now(), asked)
        store.update { if (it.vaultId == before.vaultId && it.epoch == before.epoch) it.after(status) else it }
        return status
    }

    private fun judge(owner: String, status: KernelStatus?, lot: KernelDepositLot) =
        KernelDepositGate.decide(status, pins.of(owner).read(), lot, clock.now())

    private fun fresh(owner: String): KernelStatus? =
        last?.takeIf { it.owner == owner && it.version == version && clock.now() - it.at in 0 until FRESH_MS }?.status

    private companion object {
        const val FRESH_MS = 30_000L
        const val READ_TIMEOUT_MS = 3_000L
    }
}
