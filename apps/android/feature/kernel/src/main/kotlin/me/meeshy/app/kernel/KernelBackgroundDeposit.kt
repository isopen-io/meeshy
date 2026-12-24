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
     * geste en a lue oublie ses clés. Quand plus rien ne reste, l'ajout en cours se redit.
     */
    fun startable(items: List<KernelIncoming>, owner: String): List<KernelIncoming> =
        startable(items, owner, alsoMoving = emptyList()).also { rest ->
            if (rest.isEmpty()) announcer.adding()
        }

    private fun startable(items: List<KernelIncoming>, owner: String, alsoMoving: List<KernelIncoming>): List<KernelIncoming> = synchronized(lock) {
        val moving = runs.filter { it.owner == owner && !it.silenced }.flatMap { it.items } + alsoMoving
        val (again, rest) = items.partition { item -> moving.any(item::isSamePieceAs) }
        KernelKeepRun.discard(again.filter { item -> moving.none { it === item } })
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
        val underCode = underCode.items(owner)
        val run = synchronized(lock) {
            startable(items, owner, alsoMoving = underCode).takeIf { it.isNotEmpty() }?.let { Run(owner, it).also(runs::add) }
        }
        announcer.adding()
        if (run == null) return
        val job = appScope.launch(start = CoroutineStart.ATOMIC) {
            var kept = 0
            var failure: KernelDepositOutcome.Failure? = null
            try {
                KernelKeepRun.resume(run.items, from = 0) { item ->
                    if (!isActive) return@resume false
                    when (val outcome = depositor.deposit(item, pin)) {
                        KernelDepositOutcome.Kept -> true.also { kept++ }
                        is KernelDepositOutcome.Failure -> false.also { failure = outcome }
                    }
                }
            } finally {
                withContext(NonCancellable) { finish(run, kept, failure, retry, askCode) }
            }
        }
        synchronized(lock) { run.job = job }
    }

    /** On ne gardera pas [items]. Ce qui était parti sans code se retire, sauf si le code est exigé : rien ne part alors sans lui. */
    fun discard(items: List<KernelIncoming>) {
        KernelKeepRun.discard(items)
        val owner = account.current() ?: return
        if (pins.of(owner).read().setting.requiresCode) return
        appScope.launch { depositor.abandon(items) }
    }

    private fun accountChanged(owner: String?) {
        val others = synchronized(lock) { runs.filter { it.owner != owner }.onEach { it.silenced = true } }
        others.forEach { run ->
            run.job?.cancel()
            KernelKeepRun.discard(run.items)
        }
    }

    private fun finish(
        run: Run,
        kept: Int,
        failure: KernelDepositOutcome.Failure?,
        retry: (List<KernelIncoming>) -> Unit,
        askCode: (List<KernelIncoming>) -> Unit,
    ) {
        synchronized(lock) { runs.remove(run) }
        val rest = run.items.drop(kept)
        when {
            run.silenced || account.current() != run.owner -> KernelKeepRun.discard(rest)
            rest.isEmpty() -> announcer.kept(run.items)
            failure is KernelDepositOutcome.NeedsCode -> {
                if (failure.required) pins.of(run.owner).update { it.requiringCode() }
                askCode(rest)
            }
            else -> announcer.stopped((failure as? KernelDepositOutcome.Stopped)?.problem, kept, run.items.size) { account.resume(run.owner, rest, retry) }
        }
    }
}
