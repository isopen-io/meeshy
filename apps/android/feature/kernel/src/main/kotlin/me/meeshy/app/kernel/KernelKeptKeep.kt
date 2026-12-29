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
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.kept.KernelKeptParcel
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.kept.KernelKeptSource
import me.meeshy.core.kernel.kept.KernelKeptSubject
import me.meeshy.core.kernel.vault.KernelDepositor
import me.meeshy.core.kernel.vault.KernelKeepOutcome
import me.meeshy.core.kernel.vault.KernelKeptDepositor
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.sdk.model.KernelLinkMark

/** Ce qui se garde : les mots d'un message ne sont pas ceux d'un lien. */
enum class KernelKeptThing {
    MESSAGE,
    PUBLICATION,
    COMMUNITY,
    ;

    companion object {
        fun of(subject: KernelKeptSubject): KernelKeptThing = when (subject) {
            is KernelKeptSubject.Message -> MESSAGE
            is KernelKeptSubject.Link -> if (subject.mark.subject == KernelLinkMark.Subject.COMMUNITY) COMMUNITY else PUBLICATION
        }
    }
}

/** Ce que la garde d'un message ou d'un lien dit à sa fin. [forget] : le nouvel essai s'en est allé sans être demandé. */
interface KernelKeptAnnouncing {
    fun kept(thing: KernelKeptThing)

    fun alreadyKept()

    fun inProgress(thing: KernelKeptThing)

    fun notKept(thing: KernelKeptThing)

    /** Un message ne se garde pas : ce que le portillon en dit. */
    fun refused(refusal: KernelKeptRefusal)

    /** Un message dont un fichier ne se lit pas ; rien n'est gardé. [retry] `null` : le relire échouerait encore. */
    fun unread(reason: KernelKeepRefusal, forget: () -> Unit = {}, retry: (() -> Unit)? = null)

    /** Un sondage dont les réponses ne viennent pas ; rien n'est gardé, et [retry] les relit (#26612). */
    fun pollUnavailable(forget: () -> Unit, retry: () -> Unit)

    fun tooLarge()

    /** [problem] `null` : on est sorti du Kernel. */
    fun stopped(problem: KernelProblem?, forget: () -> Unit, retry: () -> Unit)

    /** La validation est partie, sa réponse s'est perdue ; [retry] ne le gardera pas deux fois. */
    fun maybeKept(thing: KernelKeptThing, forget: () -> Unit, retry: () -> Unit)

    fun unconfirmed(thing: KernelKeptThing)

    fun retryWithdrawn()
}

/**
 * « Ajouter au Kernel » sur un message entier (#26055), ou sur une publication ou une communauté, dont seul le LIEN se garde
 * (#26059) — miroir de `KernelBackgroundKeep.keep(parcel)` d'iOS : il part sans code, ou, le code donné, par le coffre ouvert
 * ([KernelBackgroundKeep]). Ce qui n'est pas parti attend ici un nouvel essai ; le compte qui sort ou le Kernel qui se ferme l'oublie.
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

    /** Ce qu'un nouvel essai relancerait. [parcel] `null` : un message qu'une coupure a arrêté avant son brouillon, [again] le refige. */
    private class Waiting(val rank: Long, val owner: String, val subject: KernelKeptSubject, val parcel: KernelKeptParcel?, val again: () -> Unit)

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
        val isTakenUp = takesUp(KernelKeptThing.of(fresh.subject), owner, askCode) { it.isSameAs(fresh.subject) }
        if (isTakenUp) fresh.draft.discard() else deposit(fresh, owner, askCode)
    }

    /** [source] figé, ses fichiers lus, part ; sinon ce qui l'arrête se dit. [again] refige tout, après une coupure. */
    fun settle(prepared: KernelKeptPrepared, source: KernelKeptSource, owner: String, again: () -> Unit, askCode: (KernelKeptParcel, String) -> Unit) =
        when (prepared) {
            is KernelKeptPrepared.Ready -> deposit(prepared.parcel, owner, askCode)
            is KernelKeptPrepared.Refused -> announcer.refused(prepared.refusal)
            is KernelKeptPrepared.Unread -> unread(prepared.reason, source, owner, again)
            KernelKeptPrepared.PollRefused -> announcer.pollUnavailable(waitAgain(source, owner, again), ::resume)
            KernelKeptPrepared.TooLarge -> announcer.tooLarge()
            KernelKeptPrepared.Invalid -> announcer.notKept(KernelKeptThing.MESSAGE)
        }

    private fun unread(reason: KernelKeepRefusal, source: KernelKeptSource, owner: String, again: () -> Unit) {
        if (reason != KernelKeepRefusal.UNREACHABLE) return announcer.unread(reason)
        announcer.unread(reason, waitAgain(source, owner, again), ::resume)
    }

    /** Un message arrêté avant son brouillon : le nouvel essai refige tout, sondage et fichiers. */
    private fun waitAgain(source: KernelKeptSource, owner: String, again: () -> Unit): () -> Unit {
        val message = source.message
        val subject = KernelKeptSubject.Message(message.id, source.authorName, excerpt = null, message.messageType, categories = emptyList(), thumbnail = null)
        return wait(owner, subject, parcel = null, again)
    }

    /** Ce message est-il déjà entre les mains de la garde ? Un échec sans doute, lui, se refige à neuf : le message a pu changer. */
    fun takesUp(messageId: String, owner: String, askCode: (KernelKeptParcel, String) -> Unit): Boolean =
        takesUp(KernelKeptThing.MESSAGE, owner, askCode) { it is KernelKeptSubject.Message && it.id == messageId }

    private fun takesUp(thing: KernelKeptThing, owner: String, askCode: (KernelKeptParcel, String) -> Unit, isIt: (KernelKeptSubject) -> Boolean): Boolean {
        if (synchronized(lock) { runs.any { isIt(it.parcel.subject) } }) {
            announcer.inProgress(thing)
            return true
        }
        val waited = remove { isIt(it.subject) }.firstOrNull() ?: return false
        if (synchronized(lock) { waiting.isEmpty() }) announcer.retryWithdrawn()
        val held = waited.parcel ?: return false
        if (held.subject is KernelKeptSubject.Message && !held.draft.mayBeKept) {
            discard(held, owner)
            return false
        }
        deposit(held, owner, askCode)
        return true
    }

    /** Le code donné : [vault], lisible, garde [parcel] sans écran puis se ferme. */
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
        return KernelKeptDepositor(depositor, pins.of(owner)).keep(parcel.draft, owner, decision.pin, recheck = parcel.recheck)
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
        val thing = KernelKeptThing.of(parcel.subject)
        if (isOver || account.current() != run.owner) return parcel.draft.discard()
        when (outcome) {
            is KernelKeepOutcome.Kept -> announcer.kept(thing)
            KernelKeepOutcome.AlreadyKept -> announcer.alreadyKept()
            KernelKeepOutcome.CodeNeeded -> askCode(parcel, run.owner)
            KernelKeepOutcome.Unconfirmed -> announcer.unconfirmed(thing)
            KernelKeepOutcome.Abandoned -> announcer.notKept(thing)
            is KernelKeepOutcome.Refused -> announcer.refused(outcome.refusal)
            is KernelKeepOutcome.Failed -> offer(parcel, run.owner, outcome.problem, askCode)
            null -> offer(parcel, run.owner, problem = null, askCode)
        }
    }

    /** Le Kernel fermé a oublié le brouillon : un lien se fige à neuf, un message se redemande, sauf s'il est peut-être déjà gardé. */
    private fun offer(parcel: KernelKeptParcel, owner: String, problem: KernelProblem?, askCode: (KernelKeptParcel, String) -> Unit) {
        val isDoubtful = parcel.draft.mayBeKept
        val thing = KernelKeptThing.of(parcel.subject)
        if (isDoubtful && parcel.draft.isSpent) return announcer.unconfirmed(thing)
        val again = (if (parcel.draft.isSpent) recomposed(parcel.subject, owner) else parcel) ?: return announcer.notKept(thing)
        val giveUp = wait(owner, again.subject, again) { deposit(again, owner, askCode) }
        if (isDoubtful) announcer.maybeKept(thing, giveUp, ::resume) else announcer.stopped(problem, giveUp, ::resume)
    }

    /** Garde ce qu'un nouvel essai relancera, et rend de quoi y renoncer, avec tout ce qui attendait déjà. */
    private fun wait(owner: String, subject: KernelKeptSubject, parcel: KernelKeptParcel?, again: () -> Unit): () -> Unit {
        val rank = synchronized(lock) {
            waiting = waiting + Waiting(++ranks, owner, subject, parcel, again)
            ranks
        }
        return { forget(remove { it.rank <= rank }) }
    }

    private fun recomposed(subject: KernelKeptSubject, owner: String): KernelKeptParcel? =
        (subject as? KernelKeptSubject.Link)?.let { KernelKeptParcel.of(it.mark, owner, clock.now()) }

    private fun resume() = remove { true }.forEach { if (account.current() == it.owner) it.again() else it.parcel?.draft?.discard() }

    private fun forget(lots: List<Waiting>) = lots.forEach { lot -> lot.parcel?.let { discard(it, lot.owner) } }

    /** Ce qui était parti sans code se retire, sauf si le code est exigé : rien ne part alors sans lui. Seul un doute se dit. */
    private fun discard(parcel: KernelKeptParcel, owner: String) {
        val wasDoubtful = parcel.draft.mayBeKept
        val thing = KernelKeptThing.of(parcel.subject)
        parcel.draft.discard()
        if (account.current() != owner) return
        if (pins.of(owner).read().setting.requiresCode) {
            if (wasDoubtful) announcer.unconfirmed(thing)
            return
        }
        appScope.launch {
            val outcome = KernelKeptDepositor(depositor, pins.of(owner)).abandon(parcel.draft)
            if (outcome == KernelKeepOutcome.Unconfirmed && account.current() == owner) announcer.unconfirmed(thing)
        }
    }

    private fun accountChanged(owner: String?) {
        remove { it.owner != owner }.forEach { it.parcel?.draft?.discard() }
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
