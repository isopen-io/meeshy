package me.meeshy.app.kernel

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.deposit.KernelDepositDecision
import me.meeshy.core.kernel.deposit.KernelDepositLot
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.kept.KernelKeptParcel
import me.meeshy.core.kernel.vault.KernelDepositor
import me.meeshy.core.kernel.vault.KernelKeepOutcome
import me.meeshy.core.kernel.vault.KernelKeptDepositor
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.sdk.model.KernelLinkMark

/** Ce que la garde d'un lien dit à sa fin. [forget] : le nouvel essai s'en est allé sans être demandé. */
interface KernelKeptAnnouncing {
    fun kept()

    fun alreadyKept()

    fun inProgress()

    fun notKept(subject: KernelLinkMark.Subject)

    /** [problem] `null` : on est sorti du Kernel. */
    fun stopped(problem: KernelProblem?, forget: () -> Unit, retry: () -> Unit)

    /** La validation est partie, sa réponse s'est perdue ; [retry] ne le gardera pas deux fois. */
    fun maybeKept(forget: () -> Unit, retry: () -> Unit)

    fun unconfirmed()

    fun retryWithdrawn()
}

/**
 * « Ajouter au Kernel » sur une publication ou une communauté (#26059, miroir de `KernelBackgroundKeep.keep(parcel)` d'iOS) :
 * son LIEN part sans code, ou, le code donné, par le coffre ouvert ([KernelBackgroundKeep]). Ce qui n'est pas parti attend
 * ici un nouvel essai ; le compte qui sort ou le Kernel qui se ferme l'oublie.
 */
@Singleton
class KernelKeptKeep @Inject constructor(
    private val router: KernelDepositRouter,
    private val depositor: KernelDepositor,
    private val pins: KernelDepositPins,
    private val background: KernelBackgroundKeep,
    private val account: KernelKeepAccount,
    private val announcer: KernelKeptAnnouncing,
    private val clock: KernelClock,
    @KernelAppScope private val appScope: CoroutineScope,
) {
    private class Run(val owner: String, val parcel: KernelKeptParcel) {
        var job: Job? = null
        var silenced = false
    }

    private class Waiting(val rank: Long, val owner: String, val parcel: KernelKeptParcel, val askCode: (KernelKeptParcel, String) -> Unit)

    private val lock = Any()
    private var runs: List<Run> = emptyList()
    private var waiting: List<Waiting> = emptyList()
    private var ranks = 0L

    init {
        appScope.launch { account.owners.collect(::accountChanged) }
    }

    /** Un lien déjà en route ne part pas deux fois ; celui dont on ignore le sort repart avec SON brouillon. [askCode] : il faut le code. */
    fun keep(mark: KernelLinkMark, askCode: (KernelKeptParcel, String) -> Unit) {
        val owner = account.current() ?: return
        val fresh = KernelKeptParcel.of(mark, owner, clock.now()) ?: return
        if (isKeeping(fresh.target)) {
            fresh.draft.discard()
            return announcer.inProgress()
        }
        val held = remove { it.parcel.target.isSameAs(fresh.target) }.firstOrNull()?.parcel
        if (held != null && synchronized(lock) { waiting.isEmpty() }) announcer.retryWithdrawn()
        if (held == null) return deposit(fresh, owner, askCode)
        fresh.draft.discard()
        deposit(held, owner, askCode)
    }

    /** Le code donné : [vault], lisible, garde le lien sans écran puis se ferme. */
    fun keepOpened(parcel: KernelKeptParcel, vault: KernelVault, owner: String, askCode: (KernelKeptParcel, String) -> Unit) {
        val run = started(parcel, owner)
        attach(run, background.keep(parcel, vault, owner) { outcome, isSilenced -> finish(run, outcome, isSilenced, askCode) })
    }

    /** La feuille s'est fermée sans garder [parcel] : on y renonce, sauf s'il est peut-être déjà gardé — le doute se redit. */
    fun giveBack(parcel: KernelKeptParcel, owner: String, askCode: (KernelKeptParcel, String) -> Unit) {
        val isDoubtful = parcel.draft.mayBeKept && !parcel.draft.isSpent && account.current() == owner
        if (isDoubtful) offer(parcel, owner, problem = null, askCode) else discard(parcel, owner)
    }

    /** Le Kernel se ferme pour tous les appareils : plus rien ici n'attend. */
    fun withdraw() {
        forget(remove { true })
        announcer.retryWithdrawn()
    }

    private fun isKeeping(target: KernelKeptLink.Target): Boolean = synchronized(lock) { runs.any { it.parcel.target.isSameAs(target) } }

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun deposit(parcel: KernelKeptParcel, owner: String, askCode: (KernelKeptParcel, String) -> Unit) {
        val run = started(parcel, owner)
        attach(
            run,
            appScope.launch(start = CoroutineStart.ATOMIC) {
                var outcome: KernelKeepOutcome? = null
                try {
                    outcome = withoutCode(parcel, owner)
                } finally {
                    withContext(NonCancellable) { finish(run, outcome, isSilenced = false, askCode) }
                }
            },
        )
    }

    private suspend fun withoutCode(parcel: KernelKeptParcel, owner: String): KernelKeepOutcome {
        val decision = router.decide(owner, KernelDepositLot.of(parcel.draft)) as? KernelDepositDecision.Deposit ?: return KernelKeepOutcome.CodeNeeded
        if (account.current() != owner) return KernelKeepOutcome.Abandoned
        return KernelKeptDepositor(depositor, pins.of(owner)).keep(parcel.draft, owner, decision.pin) { null }
    }

    private fun started(parcel: KernelKeptParcel, owner: String) = Run(owner, parcel).also { synchronized(lock) { runs = runs + it } }

    private fun attach(run: Run, job: Job) = synchronized(lock) {
        run.job = job
        if (run.silenced) job.cancel()
    }

    private fun finish(run: Run, outcome: KernelKeepOutcome?, isSilenced: Boolean, askCode: (KernelKeptParcel, String) -> Unit) {
        val isOver = synchronized(lock) {
            runs = runs - run
            run.silenced || isSilenced
        }
        val parcel = run.parcel
        if (isOver || account.current() != run.owner) return parcel.draft.discard()
        when (outcome) {
            is KernelKeepOutcome.Kept -> announcer.kept()
            KernelKeepOutcome.AlreadyKept -> announcer.alreadyKept()
            KernelKeepOutcome.CodeNeeded -> askCode(parcel, run.owner)
            KernelKeepOutcome.Unconfirmed -> announcer.unconfirmed()
            KernelKeepOutcome.Abandoned, is KernelKeepOutcome.Refused -> announcer.notKept(parcel.mark.subject)
            is KernelKeepOutcome.Failed -> offer(parcel, run.owner, outcome.problem, askCode)
            null -> offer(parcel, run.owner, problem = null, askCode)
        }
    }

    /** Le Kernel fermé a oublié le brouillon : le lien se fige à neuf, sauf s'il est peut-être déjà gardé. */
    private fun offer(parcel: KernelKeptParcel, owner: String, problem: KernelProblem?, askCode: (KernelKeptParcel, String) -> Unit) {
        val isDoubtful = parcel.draft.mayBeKept
        if (isDoubtful && parcel.draft.isSpent) return announcer.unconfirmed()
        val again = parcel.takeUnless { it.draft.isSpent } ?: KernelKeptParcel.of(parcel.mark, owner, clock.now()) ?: return
        val rank = synchronized(lock) {
            waiting = waiting + Waiting(++ranks, owner, again, askCode)
            ranks
        }
        val giveUp = { forget(remove { it.rank <= rank }) }
        if (isDoubtful) announcer.maybeKept(giveUp, ::resume) else announcer.stopped(problem, giveUp, ::resume)
    }

    private fun resume() = remove { true }.forEach { if (account.current() == it.owner) deposit(it.parcel, it.owner, it.askCode) else it.parcel.draft.discard() }

    private fun forget(lots: List<Waiting>) = lots.forEach { discard(it.parcel, it.owner) }

    /** Ce qui était parti sans code se retire, sauf si le code est exigé : rien ne part alors sans lui. Seul un doute se dit. */
    private fun discard(parcel: KernelKeptParcel, owner: String) {
        val wasDoubtful = parcel.draft.mayBeKept
        parcel.draft.discard()
        if (account.current() != owner) return
        if (pins.of(owner).read().setting.requiresCode) {
            if (wasDoubtful) announcer.unconfirmed()
            return
        }
        appScope.launch {
            val outcome = KernelKeptDepositor(depositor, pins.of(owner)).abandon(parcel.draft)
            if (outcome == KernelKeepOutcome.Unconfirmed && account.current() == owner) announcer.unconfirmed()
        }
    }

    private fun accountChanged(owner: String?) {
        remove { it.owner != owner }.forEach { it.parcel.draft.discard() }
        val others = synchronized(lock) { runs.filter { it.owner != owner }.onEach { it.silenced = true } }
        others.forEach {
            it.parcel.draft.discard()
            it.job?.cancel()
        }
    }

    private fun remove(concerned: (Waiting) -> Boolean): List<Waiting> = synchronized(lock) {
        val (removed, left) = waiting.partition(concerned)
        waiting = left
        removed
    }
}
