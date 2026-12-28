package me.meeshy.app.kernel

import java.util.Collections
import java.util.IdentityHashMap
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.deposit.KernelDepositPin
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.keep.KernelKeepRun
import me.meeshy.core.kernel.vault.KernelDepositOutcome
import me.meeshy.core.kernel.vault.KernelDepositor
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelKeepPermit
import me.meeshy.core.kernel.vault.KernelProblem

/**
 * La garde SANS code (#25158) : aucune feuille, aucun coffre, aucune clé du Kernel — l'arrière-plan ne la coupe donc pas,
 * contrairement à [KernelBackgroundKeep]. Le compte qui change, si : ses médias ne sont pas au suivant.
 */
@Singleton
class KernelBackgroundDeposit @Inject constructor(
    private val depositor: KernelDepositor,
    private val pins: KernelDepositPins,
    private val account: KernelKeepAccount,
    private val announcer: KernelKeepAnnouncing,
    private val retries: KernelKeepRetries,
    private val underCode: KernelBackgroundKeep,
    @KernelAppScope private val appScope: CoroutineScope,
) {
    private class Run(val owner: String, val items: List<KernelIncoming>) {
        var job: Job? = null
        var silenced = false
    }

    private val lock = Any()
    private val runs = Collections.newSetFromMap(IdentityHashMap<Run, Boolean>())

    init {
        appScope.launch { account.owners.collect(::accountChanged) }
    }

    /**
     * Ce qui de [items] n'est pas déjà en route pour [owner] : une pièce ne part jamais deux fois, et la copie qu'un second
     * geste en a lue oublie ses clés. Celle qui attendait un nouvel essai ne l'attend plus ([KernelKeepRetries.takeUp]). Quand
     * plus rien ne reste, l'ajout en cours se redit ; un lot vide n'est jamais en cours.
     */
    fun startable(items: List<KernelIncoming>, owner: String): List<KernelIncoming> =
        startable(items, owner, alsoMoving = emptyList()).also { rest ->
            if (rest.isEmpty() && items.isNotEmpty()) announcer.adding()
        }

    private fun startable(items: List<KernelIncoming>, owner: String, alsoMoving: List<KernelIncoming>): List<KernelIncoming> = synchronized(lock) {
        val moving = runs.filter { it.owner == owner && !it.silenced }.flatMap { it.items } + alsoMoving
        val (again, rest) = retries.takeUp(items, owner).partition { item -> moving.any(item::isSamePieceAs) }
        retries.discard(again.filter { item -> moving.none { it === item } }, owner)
        rest
    }

    /**
     * Garde [items] pour [owner] sous [pin], et le dit aussitôt. Ce que la passerelle refuse part vers [askCode], avec tout ce
     * qui reste du lot et sans un mot ; une panne de réseau s'annonce et se reprend par [retry]. Une pièce déjà en route, sans
     * code ou sous le code qui vient d'être saisi, n'y part pas deux fois ; ce qu'un changement de compte a coupé ne compte plus.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun deposit(
        items: List<KernelIncoming>,
        owner: String,
        pin: KernelDepositPin,
        retry: (List<KernelIncoming>) -> Unit,
        askCode: (List<KernelIncoming>) -> Unit,
    ) {
        val live = items.filterNot { it.isReleased }
        if (live.isEmpty()) return
        val heldUnderCode = underCode.items(owner)
        val run = synchronized(lock) {
            if (account.current() != owner) return KernelKeepRun.discard(live)
            startable(live, owner, alsoMoving = heldUnderCode).takeIf { it.isNotEmpty() }?.let { Run(owner, it).also(runs::add) }
        }
        announcer.adding()
        if (run == null) return
        val job = appScope.launch(start = CoroutineStart.ATOMIC) {
            var done = 0
            val refused = mutableListOf<KernelIncoming>()
            var failure: KernelDepositOutcome.Failure? = null
            try {
                KernelKeepRun.resume(run.items, from = 0) { item ->
                    if (!isActive || !stays(run)) return@resume false
                    val permit = item.permit()
                    if (!isActive || !stays(run)) return@resume false
                    when (permit) {
                        KernelKeepPermit.GRANTED -> Unit
                        KernelKeepPermit.UNREADABLE -> return@resume false.also { failure = KernelDepositOutcome.Stopped(KernelProblem.GENERIC) }
                        KernelKeepPermit.WITHDRAWN -> {
                            refused += item
                            done++
                            return@resume true
                        }
                    }
                    when (val outcome = depositor.deposit(item, pin)) {
                        KernelDepositOutcome.Kept -> true.also { done++ }
                        is KernelDepositOutcome.Failure -> false.also { failure = outcome }
                    }
                }
            } finally {
                withContext(NonCancellable) { finish(run, done, refused, failure, retry, askCode) }
            }
        }
        synchronized(lock) {
            run.job = job
            if (run.silenced) job.cancel()
        }
    }

    /** Rien ne part sous un autre compte que celui du lot, même avant que son changement ne soit lu. */
    private fun stays(run: Run): Boolean = account.current() == run.owner && synchronized(lock) { !run.silenced }

    private fun accountChanged(owner: String?) {
        val others = synchronized(lock) { runs.filter { it.owner != owner }.onEach { it.silenced = true } }
        others.forEach { run ->
            run.job?.cancel()
            KernelKeepRun.discard(run.items)
        }
    }

    private fun finish(
        run: Run,
        done: Int,
        refused: List<KernelIncoming>,
        failure: KernelDepositOutcome.Failure?,
        retry: (List<KernelIncoming>) -> Unit,
        askCode: (List<KernelIncoming>) -> Unit,
    ) {
        synchronized(lock) { runs.remove(run) }
        val rest = run.items.drop(done)
        if (!stays(run)) return KernelKeepRun.discard(rest)
        retries.refuse(refused, run.owner)
        val kept = run.items.take(done) - refused.toSet()
        when {
            rest.isEmpty() -> if (kept.isNotEmpty()) announcer.kept(kept, withoutCode = true)
            failure is KernelDepositOutcome.NeedsCode -> {
                if (failure.required) pins.of(run.owner).update { it.requiringCode() }
                askCode(rest)
            }
            else -> retries.offer(rest, run.owner, (failure as? KernelDepositOutcome.Stopped)?.problem, kept.size, run.items.size, retry)
        }
    }
}
