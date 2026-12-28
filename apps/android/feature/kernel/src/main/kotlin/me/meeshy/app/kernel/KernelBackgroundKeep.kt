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
import me.meeshy.core.kernel.deposit.KernelDepositPinStore
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepRun
import me.meeshy.core.kernel.kept.KernelKeptParcel
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelKeepOutcome
import me.meeshy.core.kernel.vault.KernelKeepPermit
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind

/** Le compte qui garde : l'identifiant d'un compte INSCRIT, `null` pour un invité ou personne — un invité n'a pas de Kernel. */
interface KernelKeepAccount {
    val owners: Flow<String?>

    fun current(): String?

    /** Ses langues de lecture, dans l'ordre. */
    fun readerLanguages(): List<String> = emptyList()
}

/** L'épingle de [owner], qui ne suit que l'état rendu à son compte. Sans compte connu, il n'y a pas d'épingle à garder. */
internal fun KernelDepositPins.of(owner: String?, account: KernelKeepAccount): KernelDepositPinStore = of(owner) { account.current() == owner }

class SessionKernelKeepAccount @Inject constructor(private val session: SessionRepository) : KernelKeepAccount {
    override val owners: Flow<String?> = session.currentUser.map { it?.takeIf { user -> user.isAnonymous != true }?.id }.distinctUntilChanged()

    override fun current(): String? = session.currentUser.value?.takeIf { it.isAnonymous != true }?.id

    override fun readerLanguages(): List<String> = ReaderPrism.displayed(session.currentUser.value, ContentKind.MESSAGE)
}

/** Ce que la garde dit par les toasts du kit : un ajout sans code en route, le vert d'un média gardé, l'échec et de quoi reprendre, un refus. */
interface KernelKeepAnnouncing {
    /** Un ajout sans code vient de partir, ou part déjà. */
    fun adding()

    /** [withoutCode] : aucune feuille n'a dit ce qui se garde ; la fin le dit. */
    fun kept(items: List<KernelIncoming>, withoutCode: Boolean)

    /**
     * [problem] : ce que le coffre a refusé ; `null` — on est SORTI du Kernel (arrière-plan, verrouillage ailleurs). [failed] :
     * les noms de ce qui n'est pas gardé. [forget] : le nouvel essai s'en est allé sans être demandé, rien ne le redemandera.
     */
    fun stopped(problem: KernelProblem?, kept: Int, total: Int, failed: List<String>, forget: () -> Unit = {}, retry: () -> Unit)

    /** La validation est partie, sa réponse s'est perdue : [doubtful] est peut-être gardé, et [retry] ne le gardera pas deux fois. */
    fun maybeKept(kept: Int, total: Int, doubtful: List<String>, forget: () -> Unit = {}, retry: () -> Unit)

    /** On renonce à ce qui est peut-être gardé : seul le Kernel, ouvert, le dira. */
    fun unconfirmed()

    /**
     * [retry] relance la garde sur les MÊMES requêtes ; seul un média injoignable l'offre. [forget] : rien ne le relancera —
     * aucun nouvel essai offert, ou celui offert s'en est allé. L'un OU l'autre, une fois. [name] : celui du média refusé.
     */
    fun refused(reason: KernelKeepRefusal, name: String?, forget: () -> Unit, retry: () -> Unit)

    /** Ce qui restait à garder est oublié : le toast qui proposait de réessayer s'en va. */
    fun retryWithdrawn()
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
    private val retries: KernelKeepRetries,
    private val stateEvents: KernelStateEvents,
    private val foreground: KernelForeground,
    @KernelAppScope private val appScope: CoroutineScope,
) {
    private class Run(val owner: String?, val items: List<KernelIncoming> = emptyList()) {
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
     * Garde [items], demandés par [owner], à partir de [from] sous [vault], déjà lisible. Un coffre déjà en garde n'en reçoit pas une seconde.
     * [retry] rouvre la feuille sur ce qui reste, sous les MÊMES instances. Appelée sur le fil principal. La garde démarre
     * atomiquement : coupée avant même sa première instruction (l'app passe en arrière-plan aussitôt), elle passe quand
     * même par sa fin — elle sort du Kernel, le dit, et rend le coffre.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun keep(items: List<KernelIncoming>, from: Int, vault: KernelVault, owner: String?, retry: (List<KernelIncoming>) -> Unit): Job {
        watchForeground()
        val run = synchronized(lock) {
            runs[vault]?.job?.let { return it }
            Run(owner, items).also { runs[vault] = it }
        }
        vault.narrowKeys(items.map { it.category }.toSet())
        vault.clearError()
        val job = appScope.launch(start = CoroutineStart.ATOMIC) {
            var done = from
            var isUnread = false
            val refused = mutableListOf<KernelIncoming>()
            try {
                KernelKeepRun.resume(items, from) { item ->
                    if (!isActive || account.current() != owner) return@resume false
                    val permit = item.permit()
                    if (!isActive) return@resume false
                    when (permit) {
                        KernelKeepPermit.GRANTED -> Unit
                        KernelKeepPermit.UNREADABLE -> return@resume false.also { isUnread = true }
                        KernelKeepPermit.WITHDRAWN -> {
                            refused += item
                            done++
                            return@resume true
                        }
                    }
                    isActive && account.current() == owner && vault.library.add(item, relists = false).also { added -> if (added) done++ }
                }
                if (vault.state.value.lastError == null) vault.library.relist(items.subList(from, done).map { it.category }.toSet())
                vault.deposits.settled()
            } finally {
                withContext(NonCancellable) {
                    val problem = vault.state.value.lastError ?: KernelProblem.GENERIC.takeIf { isUnread }
                    vault.leave()
                    finish(vault, run, items, done, refused, problem, retry)
                }
            }
        }
        synchronized(lock) { run.job = job }
        return job
    }

    /**
     * Garde le LIEN de [parcel] (#26059) : la clé du dossier se pose, puis [vault] ne tient plus qu'elle. [finished] reçoit
     * l'issue, `null` si l'on est sorti du Kernel, et si la garde se tait (le compte sort) ; un brouillon échoué reste à celui
     * qui l'a remis.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun keep(parcel: KernelKeptParcel, vault: KernelVault, owner: String, finished: (outcome: KernelKeepOutcome?, isSilenced: Boolean) -> Unit): Job {
        watchForeground()
        val run = synchronized(lock) {
            runs[vault]?.job?.let { return it }
            Run(owner).also { runs[vault] = it }
        }
        vault.clearError()
        val job = appScope.launch(start = CoroutineStart.ATOMIC) {
            var outcome: KernelKeepOutcome? = null
            try {
                if (!isActive || account.current() != owner) return@launch
                val isReady = vault.kept.prepare()
                vault.narrowKeys(emptySet(), keepsKept = true)
                outcome = if (isReady) vault.kept.keep(parcel, owner) else KernelKeepOutcome.Failed(vault.state.value.lastError ?: KernelProblem.GENERIC)
                vault.deposits.settled()
            } finally {
                withContext(NonCancellable) {
                    vault.kept.release(parcel.draft)
                    vault.leave()
                    synchronized(lock) { if (runs[vault] === run) runs.remove(vault) }
                    finished(outcome, run.silenced)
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
        done: Int,
        refused: List<KernelIncoming>,
        problem: KernelProblem?,
        retry: (List<KernelIncoming>) -> Unit,
    ) {
        synchronized(lock) { if (runs[vault] === run) runs.remove(vault) }
        val rest = items.drop(done)
        if (run.silenced || account.current() != run.owner) return KernelKeepRun.discard(rest)
        retries.refuse(refused, run.owner)
        val kept = items.take(done) - refused.toSet()
        if (rest.isNotEmpty()) return retries.offer(rest, run.owner, problem, kept.size, items.size, retry)
        if (kept.isNotEmpty()) announcer.kept(kept, withoutCode = false)
    }
}
