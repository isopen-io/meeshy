package me.meeshy.app.kernel

import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.keep.KernelKeepIncoming
import me.meeshy.core.kernel.keep.KernelKeepOffer
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepRun
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.core.kernel.screen.KernelEntryAvailability
import me.meeshy.core.kernel.screen.KernelServed
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.vault.KernelIncoming

/** Un lot prêt pour la feuille G6 : les médias déjà lus en mémoire et dérivés, dans l'ordre où l'hôte les a donnés. */
class KernelKeepBatch(val items: List<KernelIncoming>)

/** Où l'application mène l'utilisateur pour une garde : la feuille G6, ou le Kernel (« Ouvrir » du toast vert). */
enum class KernelKeepNavigation { SHEET, KERNEL }

/** Ce que l'application doit présenter pour une garde : l'hôte de navigation le lit, ce type ne sait rien des routes. */
@Singleton
class KernelKeepNavigator @Inject constructor() {
    private val mutable = MutableSharedFlow<KernelKeepNavigation>(extraBufferCapacity = 1)

    val navigation: SharedFlow<KernelKeepNavigation> = mutable.asSharedFlow()

    fun sheet() {
        mutable.tryEmit(KernelKeepNavigation.SHEET)
    }

    /** « Ouvrir » du toast vert : le Kernel se présente par-dessus ce qui est à l'écran. */
    fun kernel() {
        mutable.tryEmit(KernelKeepNavigation.KERNEL)
    }
}

/** Les mots d'un média sans nom : le genre dans la langue de l'utilisateur et l'instant, comme une pièce de l'appareil. */
interface KernelKeepLabels {
    fun untitled(category: KernelCategory): String

    fun stamp(epochMs: Long): String
}

/** La préparation d'un lot : tous les médias lus, ou aucun — un média trop lourd ou injoignable se dit, rien ne s'ouvre. */
object KernelKeepPreparation {
    sealed interface Outcome {
        class Ready(val items: List<KernelIncoming>) : Outcome

        data class Refused(val reason: KernelKeepRefusal) : Outcome
    }

    suspend fun prepare(
        requests: List<KernelKeepRequest>,
        fetch: suspend (KernelKeepRequest) -> KernelKeepFetch,
        build: (KernelPlainSource, KernelKeepRequest) -> KernelIncoming,
    ): Outcome {
        val items = mutableListOf<KernelIncoming>()
        for (request in requests) {
            when (val fetched = fetch(request)) {
                is KernelKeepFetch.Read -> items += build(fetched.source, request)
                is KernelKeepFetch.Refused -> {
                    KernelKeepRun.discard(items)
                    return Outcome.Refused(fetched.reason)
                }
            }
        }
        return Outcome.Ready(items.toList())
    }
}

/**
 * « Ajouter au Kernel » de toute l'application (#24445, miroir de `MediaSaveCoordinator.keepInKernel` + `KernelBackgroundKeep`
 * d'iOS). Il dit si le verbe existe — un compte INSCRIT, un client OPAQUE, un `/me/kernel` servi —, lit les médias EN MÉMOIRE,
 * puis demande la feuille G6 ; la feuille finie, la garde continue en arrière-plan ([KernelBackgroundKeep]).
 */
@Singleton
class KernelKeepCoordinator @Inject constructor(
    private val service: KernelServiceProviding,
    private val clients: KernelClientProviding,
    private val account: KernelKeepAccount,
    private val fetcher: KernelKeepFetching,
    private val labels: KernelKeepLabels,
    private val announcer: KernelKeepAnnouncing,
    private val navigator: KernelKeepNavigator,
    private val clock: KernelClock,
    @KernelAppScope private val appScope: CoroutineScope,
) : KernelKeeping {

    private val served = MutableStateFlow(KernelServed.UNKNOWN)
    private val refreshing = AtomicBoolean(false)
    private val hasClient = MutableStateFlow(false)
    private val lock = Any()
    private var preparing = false
    private var showing = false
    private var pending: KernelKeepBatch? = null

    override val isAvailable: StateFlow<Boolean> =
        combine(account.owners, served, hasClient) { owner, verdict, client -> KernelKeepOffer.isAvailable(verdict, client, owner != null) }
            .stateIn(appScope, SharingStarted.Eagerly, false)

    init {
        appScope.launch {
            account.owners.collectLatest { owner ->
                served.value = KernelServed.UNKNOWN
                synchronized(lock) { pending }?.let(::drop)
                if (owner != null) probe()
            }
        }
    }

    override fun refresh() {
        if (served.value != KernelServed.UNKNOWN || account.current() == null) return
        if (!refreshing.compareAndSet(false, true)) return
        appScope.launch {
            try {
                probe()
            } finally {
                refreshing.set(false)
            }
        }
    }

    private suspend fun probe() {
        val client = clients.client() != null
        hasClient.value = client
        if (!client) return
        val error = try {
            service.status()
            null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            failure
        }
        served.value = KernelEntryAvailability.verdict(error)
    }

    override fun keep(requests: List<KernelKeepRequest>) {
        if (requests.isEmpty() || !isAvailable.value) return
        synchronized(lock) {
            if (preparing) return
            preparing = true
        }
        val owner = account.current()
        appScope.launch {
            try {
                val prepared = KernelKeepPreparation.prepare(requests, fetcher::fetch, ::incoming)
                when {
                    account.current() != owner -> (prepared as? KernelKeepPreparation.Outcome.Ready)?.let { KernelKeepRun.discard(it.items) }
                    prepared is KernelKeepPreparation.Outcome.Ready -> present(KernelKeepBatch(prepared.items))
                    prepared is KernelKeepPreparation.Outcome.Refused -> announcer.refused(prepared.reason)
                }
            } finally {
                synchronized(lock) { preparing = false }
            }
        }
    }

    /**
     * « Réessayer » d'une garde arrêtée, ou un lot neuf : la feuille revient sur CES éléments, mêmes identifiants client.
     * Une feuille déjà à l'écran ne s'en voit pas empiler une seconde (miroir du présentateur d'iOS) : le lot est oublié.
     */
    fun present(batch: KernelKeepBatch) {
        if (batch.items.isEmpty()) return
        val replaced = synchronized(lock) {
            if (showing) return KernelKeepRun.discard(batch.items)
            pending.also { pending = batch }
        }
        replaced?.takeIf { it !== batch }?.let(::drop)
        navigator.sheet()
    }

    /** La feuille prend le lot une fois : une seconde feuille (une route restaurée) ne le reprend pas. */
    fun take(): KernelKeepBatch? = synchronized(lock) {
        showing = true
        pending.also { pending = null }
    }

    /** La feuille est partie : la suivante peut se présenter. */
    fun sheetClosed() {
        synchronized(lock) { showing = false }
    }

    private fun drop(batch: KernelKeepBatch) {
        synchronized(lock) { if (pending === batch) pending = null }
        KernelKeepRun.discard(batch.items)
    }

    private fun incoming(source: KernelPlainSource, request: KernelKeepRequest): KernelIncoming =
        KernelKeepIncoming.of(source, request, stamp = labels.stamp(clock.now()), untitled = labels::untitled)
}
