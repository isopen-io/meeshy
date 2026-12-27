package me.meeshy.core.kernel.vault

import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelSetupFlow
import me.meeshy.core.kernel.screen.KernelSetupStep
import me.meeshy.core.kernel.service.KernelCategory

/**
 * L'assistant de création, tenu par le coffre et donc par le ViewModel (#23918), miroir de `KernelVaultModel+Setup`
 * d'iOS. Ses codes ne vivent qu'en mémoire : une recréation de l'écran le retrouve à la même étape, une sortie du Kernel
 * ([pageLeft]) et la fin du processus l'oublient. La création court sur la portée du coffre, qui survit à l'écran.
 */
public class KernelSetupAssistant internal constructor(private val vault: KernelVault) {
    private val mutable = MutableStateFlow(KernelSetupFlow())
    public val flow: StateFlow<KernelSetupFlow> = mutable.asStateFlow()

    private val working = AtomicBoolean(false)

    /** L'assistant a quitté la présentation : son hôte le garde à l'écran, coffre ouvert compris, jusqu'à [finish]. */
    public val inProgress: Boolean get() = inProgress(flow.value)

    public fun update(change: (KernelSetupFlow) -> KernelSetupFlow) {
        mutable.update(change)
    }

    /** Tout ce qui a été tapé s'oublie. */
    public fun finish() {
        mutable.value = KernelSetupFlow()
    }

    /** On a quitté le Kernel, ou sa session a pris fin : un assistant pas encore créé repart de zéro, sans aucun code. */
    internal fun pageLeft() = update(KernelSetupFlow::pageLeft)

    /** Le pavé qui reprend les codes en attente paraît ([KernelVault.codePadShown]). */
    public suspend fun codePadShown(): Unit = vault.codePadShown()

    /** « Prêt » n'a de sens que dans le Kernel ouvert : refermé, on rend sa porte. */
    public fun settle() {
        if (flow.value.step == KernelSetupStep.Ready && !vault.isOpen) finish()
    }

    /** Crée le Kernel, UNE fois, quand l'assistant en est là ; un écran recréé peut rappeler sans en lancer une seconde. */
    public fun startCreation(create: suspend (String, KernelCodeKind?) -> KernelCreateOutcome) {
        val asked = flow.value
        val code = asked.code
        if (asked.step != KernelSetupStep.Creating || code == null) return
        once {
            val chosen = asked.categoryCodes
            when (create(code, asked.kind)) {
                KernelCreateOutcome.CREATED -> posed(chosen, vault.applyOwnCodes(chosen))
                KernelCreateOutcome.CREATED_BUT_LOCKED -> posed(chosen, chosen)
                KernelCreateOutcome.UNCONFIRMED -> {
                    vault.refresh()
                    if (vault.state.value.phase is KernelPhase.Locked) posed(chosen, chosen) else creationRefuted()
                }
                KernelCreateOutcome.FAILED -> update { it.creationFailed() }
            }
            settle()
        }
    }

    /** Les codes de dossier restés en attente, posés une fois le Kernel ouvert. */
    public fun applyPendingCodes() {
        val chosen = flow.value.categoryCodes
        if (flow.value.step != KernelSetupStep.OwnCodesPending || !vault.isOpen) return
        once {
            val remaining = vault.applyOwnCodes(chosen)
            if (flow.value.step == KernelSetupStep.OwnCodesPending) posed(chosen, remaining)
            settle()
        }
    }

    private fun creationRefuted() {
        vault.creationRefuted()
        update { it.creationFailed() }
    }

    private fun posed(chosen: Map<KernelCategory, String>, remaining: Map<KernelCategory, String>) =
        update { it.created(remaining, chosen.size - remaining.size) }

    private fun once(work: suspend () -> Unit) {
        if (!working.compareAndSet(false, true)) return
        vault.launch {
            try {
                work()
            } finally {
                working.set(false)
            }
        }
    }

    public companion object {
        public fun inProgress(flow: KernelSetupFlow): Boolean = flow.step != KernelSetupStep.Welcome
    }
}
