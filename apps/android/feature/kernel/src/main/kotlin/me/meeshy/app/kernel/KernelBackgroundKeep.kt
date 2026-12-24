package me.meeshy.app.kernel

import java.util.IdentityHashMap
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepRun
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.sdk.session.SessionRepository

/** Le compte qui garde : l'identifiant d'un compte INSCRIT, `null` pour un invité ou personne — un invité n'a pas de Kernel. */
interface KernelKeepAccount {
    val owners: Flow<String?>

    fun current(): String?
}

/** « Réessayer » ne vaut que pour le compte qui l'a vu naître : sous un autre, [rest] se jette et rien ne part. */
internal fun KernelKeepAccount.resume(owner: String?, rest: List<KernelIncoming>, retry: (List<KernelIncoming>) -> Unit) {
    if (current() == owner) retry(rest) else KernelKeepRun.discard(rest)
}

class SessionKernelKeepAccount @Inject constructor(private val session: SessionRepository) : KernelKeepAccount {
    override val owners: Flow<String?> = session.currentUser.map { it?.takeIf { user -> user.isAnonymous != true }?.id }.distinctUntilChanged()

    override fun current(): String? = session.currentUser.value?.takeIf { it.isAnonymous != true }?.id
}

/** Ce que la garde dit par les toasts du kit : un ajout sans code en route, le vert d'un média gardé, l'échec et de quoi reprendre, un refus. */
interface KernelKeepAnnouncing {
    /** Un ajout sans code vient de partir, ou part déjà. */
    fun adding()

    fun kept(items: List<KernelIncoming>)

    /** [problem] : ce que le coffre a refusé ; `null` — on est SORTI du Kernel (arrière-plan, verrouillage ailleurs). */
    fun stopped(problem: KernelProblem?, kept: Int, total: Int, retry: () -> Unit)

    /** [retry] relance la garde sur les MÊMES requêtes ; seul un média injoignable l'offre. */
    fun refused(reason: KernelKeepRefusal, retry: () -> Unit)
}

/**
 * G7 (#24445, miroir de `KernelBackgroundKeep` d'iOS) — la feuille G6 se ferme dès que le Kernel est lisible et remet ici le
 * coffre qui tient ses clés : la garde ne garde que celles des dossiers qu'elle remplit ([KernelVault.narrowKeys]), continue
 * sans écran, puis SORT du Kernel (clés effacées, session révoquée). Les clés ne survivent à rien de ce qui ferme le Kernel
 * ailleurs : l'app en arrière-plan, un `kernel:state` d'un autre appareil, la sortie ou le changement de compte. Une garde
 * coupée par la sortie du compte ne dit rien et ne propose rien : ses médias n'appartiennent pas au compte suivant.
 */
@Singleton
class KernelBackgroundKeep @Inject constructor(
    private val account: KernelKeepAccount,
    private val announcer: KernelKeepAnnouncing,
    private val stateEvents: KernelStateEvents,
    private val foreground: KernelForeground,
    @KernelAppScope private val appScope: CoroutineScope,
) {
    private class Run(val owner: String?, val items: List<KernelIncoming>) {
        var job: Job? = null
        var silenced = false
    }

    private val lock = Any()
    private val runs = IdentityHashMap<KernelVault, Run>()
    private var watchingForeground = false

    init {
        appScope.launch { account.owners.collect(::accountChanged) }
        appScope.launch { stateEvents.events.collect { event -> held().forEach { it.stateChanged(event) } } }
    }

    /** Des gardes en vol : leur coffre tient encore des clés. */
    val isKeeping: Boolean get() = synchronized(lock) { runs.isNotEmpty() }

    /** Ce qui se garde encore pour [owner], sous le code qu'il a donné ; une garde coupée ne compte plus. */
    internal fun items(owner: String): List<KernelIncoming> =
        synchronized(lock) { runs.values.filter { it.owner == owner && !it.silenced }.flatMap { it.items } }

    /** La garde tient-elle CE coffre ? Seulement alors la feuille lui laisse ses clés en se fermant. */
    fun holds(vault: KernelVault): Boolean = synchronized(lock) { runs.containsKey(vault) }

    /**
     * Garde [items], le lot de [owner], à partir de [from] sous [vault], déjà lisible ; sous un autre compte, rien n'y entre. Un coffre déjà en garde n'en reçoit pas une seconde.
     * [retry] rouvre la feuille sur ce qui reste, sous les MÊMES instances. Appelée sur le fil principal. La garde démarre
     * atomiquement : coupée avant même sa première instruction (l'app passe en arrière-plan aussitôt), elle passe quand
     * même par sa fin — elle sort du Kernel, le dit, et rend le coffre.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun keep(items: List<KernelIncoming>, owner: String?, from: Int, vault: KernelVault, retry: (List<KernelIncoming>) -> Unit): Job {
        watchForeground()
        val run = synchronized(lock) {
            runs[vault]?.job?.let { return it }
            Run(owner, items).also { runs[vault] = it }
        }
        vault.narrowKeys(items.map { it.category }.toSet())
        vault.clearError()
        val job = appScope.launch(start = CoroutineStart.ATOMIC) {
            var kept = from
            try {
                KernelKeepRun.resume(items, from) { item ->
                    isActive && account.current() == owner && vault.library.add(item).also { added -> if (added) kept++ }
                }
                vault.deposits.settled()
            } finally {
                withContext(NonCancellable) {
                    val problem = vault.state.value.lastError
                    vault.leave()
                    finish(vault, run, items, kept, problem, retry)
                }
            }
        }
        synchronized(lock) { run.job = job }
        return job
    }

    /** L'arrière-plan sort de chaque Kernel encore ouvert pour une garde : ses envois s'arrêtent et le disent. */
    fun leaveAll() {
        held().forEach { vault ->
            synchronized(lock) { runs[vault]?.job }?.cancel()
            vault.wentToBackground()
        }
    }

    /** Le compte a changé (ou s'est déconnecté) : les gardes d'un autre compte sortent du Kernel sans un mot. */
    fun accountChanged(owner: String?) {
        val others = synchronized(lock) { runs.filterValues { it.owner != owner }.onEach { (_, run) -> run.silenced = true } }
        others.forEach { (vault, run) ->
            run.job?.cancel()
            vault.leave()
        }
    }

    /** Observée à la première garde, depuis le fil principal qui la remet : l'arrière-plan de l'APP coupe toutes les gardes. */
    private fun watchForeground() {
        if (watchingForeground) return
        watchingForeground = true
        foreground.observe(onBackground = ::leaveAll, onForeground = {})
    }

    private fun held(): List<KernelVault> = synchronized(lock) { runs.keys.toList() }

    private fun finish(
        vault: KernelVault,
        run: Run,
        items: List<KernelIncoming>,
        kept: Int,
        problem: KernelProblem?,
        retry: (List<KernelIncoming>) -> Unit,
    ) {
        synchronized(lock) { if (runs[vault] === run) runs.remove(vault) }
        val rest = items.drop(kept)
        if (run.silenced || account.current() != run.owner) return KernelKeepRun.discard(rest)
        if (rest.isEmpty()) return announcer.kept(items)
        announcer.stopped(problem, kept, items.size) { account.resume(run.owner, rest, retry) }
    }
}
