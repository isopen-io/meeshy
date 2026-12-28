package me.meeshy.app.kernel

import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.chosenName
import me.meeshy.core.kernel.deposit.KernelDepositDecision
import me.meeshy.core.kernel.deposit.KernelDepositLot
import me.meeshy.core.kernel.keep.KernelKeepIncoming
import me.meeshy.core.kernel.keep.KernelKeepOffer
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepRun
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.kept.KernelKeptParcel
import me.meeshy.core.kernel.kept.KernelKeptSource
import me.meeshy.core.kernel.screen.KernelEntryAvailability
import me.meeshy.core.kernel.screen.KernelServed
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelStateEvent
import me.meeshy.sdk.model.KernelLinkMark

/**
 * Un lot prêt pour la feuille G6 : les médias déjà lus en mémoire et dérivés, dans l'ordre où l'hôte les a donnés, et le
 * compte qui l'a demandé — aucun autre ne le range (#26073). [parcel] : à la place de médias, un message (#26055) ou un lien (#26059) à garder.
 */
class KernelKeepBatch(val items: List<KernelIncoming>, val owner: String?, val parcel: KernelKeptParcel? = null)

/** Où l'application mène l'utilisateur pour une garde : la feuille G6, ou le Kernel (« Ouvrir » du toast vert). */
enum class KernelKeepNavigation { SHEET, KERNEL }

/**
 * Ce que l'application doit présenter pour une garde : l'hôte de navigation le lit, ce type ne sait rien des routes. Un
 * ÉTAT, jamais un événement (relecture de #24445) : une feuille demandée pendant que l'activité se recrée (thème, langue,
 * taille de police) attend le prochain hôte au lieu de disparaître avec le lot qu'elle devait prendre.
 */
@Singleton
class KernelKeepNavigator @Inject constructor() {
    private val pending = MutableStateFlow<KernelKeepNavigation?>(null)

    val navigation: StateFlow<KernelKeepNavigation?> = pending.asStateFlow()

    fun sheet() {
        pending.value = KernelKeepNavigation.SHEET
    }

    /** « Ouvrir » du toast vert : le Kernel se présente par-dessus ce qui est à l'écran. */
    fun kernel() {
        pending.value = KernelKeepNavigation.KERNEL
    }

    /** L'hôte a présenté [destination] : elle ne se représente pas. Une demande arrivée entre-temps reste. */
    fun presented(destination: KernelKeepNavigation) {
        pending.compareAndSet(destination, null)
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

        data class Refused(val reason: KernelKeepRefusal, val name: String? = null) : Outcome
    }

    suspend fun prepare(
        requests: List<KernelKeepRequest>,
        fetch: suspend (KernelKeepRequest) -> KernelKeepFetch,
        build: (KernelPlainSource, KernelKeepRequest, Set<String>) -> KernelIncoming,
    ): Outcome {
        val items = mutableListOf<KernelIncoming>()
        for (request in requests) {
            val read = try {
                fetch(request)
            } catch (cancelled: CancellationException) {
                KernelKeepRun.discard(items)
                throw cancelled
            }
            when (val fetched = read) {
                is KernelKeepFetch.Read -> items += try {
                    val refusal = permissionRefusal(request)
                    if (refusal != null) {
                        (fetched.source as? AutoCloseable)?.close()
                        return refused(items, refusal, request)
                    }
                    build(fetched.source, request, items.map { it.name }.toSet())
                } catch (_: IOException) {
                    (fetched.source as? AutoCloseable)?.close()
                    return refused(items, KernelKeepRefusal.UNREADABLE, request)
                } catch (cancelled: CancellationException) {
                    (fetched.source as? AutoCloseable)?.close()
                    KernelKeepRun.discard(items)
                    throw cancelled
                }
                is KernelKeepFetch.Refused -> return refused(items, fetched.reason, request)
            }
        }
        return Outcome.Ready(items.toList())
    }

    /** La permission relue une fois le média tenu (#22821) : retirée, c'est fini ; illisible, la garde se réessaie. */
    private suspend fun permissionRefusal(request: KernelKeepRequest): KernelKeepRefusal? = try {
        KernelKeepRefusal.UNREADABLE.takeIf { request.isStillPermitted?.invoke() == false }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        KernelKeepRefusal.UNREACHABLE
    }

    private fun refused(read: List<KernelIncoming>, reason: KernelKeepRefusal, request: KernelKeepRequest): Outcome {
        KernelKeepRun.discard(read)
        return Outcome.Refused(reason, request.chosenName)
    }
}

/**
 * « Ajouter au Kernel » de toute l'application (#24445, miroir de `MediaSaveCoordinator.keepInKernel` + `KernelBackgroundKeep`
 * d'iOS). Il dit si le verbe existe — un compte INSCRIT, un client OPAQUE, un `/me/kernel` servi —, lit les médias EN MÉMOIRE,
 * puis les garde sans code ([KernelBackgroundDeposit]) ou demande la feuille G6 ; la feuille finie, la garde continue en
 * arrière-plan ([KernelBackgroundKeep]).
 */
@Singleton
class KernelKeepCoordinator @Inject constructor(
    private val router: KernelDepositRouter,
    private val deposits: KernelBackgroundDeposit,
    private val clients: KernelClientProviding,
    private val account: KernelKeepAccount,
    private val fetcher: KernelKeepFetching,
    private val labels: KernelKeepLabels,
    private val thumbnails: KernelKeepThumbnails,
    private val announcer: KernelKeepAnnouncing,
    private val retries: KernelKeepRetries,
    private val links: KernelKeptKeep,
    private val navigator: KernelKeepNavigator,
    private val clock: KernelClock,
    private val stateEvents: KernelStateEvents,
    @KernelAppScope private val appScope: CoroutineScope,
) : KernelKeeping {

    private val served = MutableStateFlow(KernelServed.UNKNOWN)
    private val refreshing = AtomicBoolean(false)
    private val hasClient = MutableStateFlow(false)
    private val preparing = MutableStateFlow(false)
    private val lock = Any()
    private var showing = false

    /** Les médias qui se lisent : le compte qui les a demandés sort, leur lecture s'arrête. */
    @Volatile
    private var preparation: Job? = null
    private var pending: KernelKeepBatch? = null

    /** Les messages et les liens qui attendent leur feuille : un par feuille, après les médias. */
    private var pendingLinks: List<KernelKeepBatch> = emptyList()
    private val keptServed = MutableStateFlow(false)
    private val messages = KernelKeptPreparer(fetcher, thumbnails, clock)

    /** Les médias que la feuille à l'écran tient, jusqu'à ce qu'elle les remette à la garde. */
    private var shown: List<KernelIncoming> = emptyList()

    /** Les lots refusés dont un nouvel essai se propose : leurs fichiers de travail vivent jusqu'à lui, ou jusqu'à l'abandon (#22821). */
    private val refusedLots = mutableSetOf<RefusedLot>()

    /** Combien de fois le Kernel s'est fermé : une reprise en attente demandée avant ne repart pas après. */
    private val closings = MutableStateFlow(0)

    /** Comparé par IDENTITÉ : le même média refusé deux fois fait deux lots, chacun avec son nouvel essai. */
    private class RefusedLot(val requests: List<KernelKeepRequest>)

    override val isAvailable: StateFlow<Boolean> =
        combine(account.owners, served, hasClient) { owner, verdict, client -> KernelKeepOffer.isAvailable(verdict, client, owner != null) }
            .stateIn(appScope, SharingStarted.Eagerly, false)

    override val isPreparing: StateFlow<Boolean> = preparing.asStateFlow()

    override val servesKept: StateFlow<Boolean> =
        combine(isAvailable, keptServed) { available, kept -> available && kept }.stateIn(appScope, SharingStarted.Eagerly, false)

    /**
     * La reprise d'une garde arrêtée de [owner], telle que la garde en arrière-plan la tient : elle ne capture que ce
     * coordinateur, jamais la feuille qui l'a remise — un ViewModel nettoyé ne survit pas dans un toast.
     */
    fun resumerFor(owner: String?): (List<KernelIncoming>) -> Unit = { rest ->
        appScope.launch(start = CoroutineStart.UNDISPATCHED) { route(KernelKeepBatch(rest, owner)) }
    }

    // Un lot n'appartient qu'au compte qui l'a demandé : seul un compte qui CHANGE le jette, jamais la première lecture du même.
    init {
        val first = account.current()
        appScope.launch {
            var known = first
            account.owners.collectLatest { owner ->
                served.value = KernelServed.UNKNOWN
                keptServed.value = false
                if (owner != known) {
                    preparation?.cancel()
                    drop()
                    synchronized(lock) { refusedLots.toList().also { refusedLots.clear() } }.forEach { release(it.requests) }
                }
                known = owner
                if (owner != null) probe(owner)
            }
        }
        appScope.launch { stateEvents.events.collect(::stateChanged) }
    }

    /** Le Kernel est verrouillé ou effacé : ce qui attendait la feuille ou un nouvel essai ne reste pas en mémoire. */
    private fun stateChanged(event: KernelStateEvent) {
        if (event.reason !in FORGETTING) return
        closings.update { it + 1 }
        drop()
        retries.withdraw()
        links.withdraw()
    }

    override fun refresh() {
        val owner = account.current() ?: return
        if (served.value != KernelServed.UNKNOWN) return
        if (!refreshing.compareAndSet(false, true)) return
        appScope.launch {
            try {
                probe(owner)
            } finally {
                refreshing.set(false)
            }
        }
    }

    private suspend fun probe(owner: String) {
        val client = clients.client() != null
        hasClient.value = client
        if (!client) return
        val error = try {
            keptServed.value = router.read(owner).supportedFolders?.contains(KernelKept.FOLDER) == true
            null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            failure
        }
        served.value = KernelEntryAvailability.verdict(error)
    }

    /**
     * Lit les médias puis demande la feuille. [isPreparing] le dit de l'appui à la fin de la lecture, succès comme refus ;
     * un second appui pendant ce temps est sans effet (comme iOS, `guard !isProcessing`), et l'indicateur le montre.
     */
    override fun keep(requests: List<KernelKeepRequest>) {
        if (!prepare(requests, fetcher::fetch)) release(requests)
    }

    override fun keep(mark: KernelLinkMark) {
        if (servesKept.value) links.keep(mark, ::present)
    }

    /**
     * Le compte se fige au geste, et la lecture se voit ([isPreparing]) ; un second geste pendant ce temps est sans effet, y
     * compris sur le nouvel essai déjà offert pour ce message.
     */
    override fun keep(source: KernelKeptSource) {
        account.current()?.let { start(source, it) }
    }

    /** `false` : une autre garde lit ses fichiers. */
    private fun start(source: KernelKeptSource, owner: String): Boolean {
        if (!servesKept.value) return true
        if (!preparing.compareAndSet(expect = false, update = true)) return false
        if (links.takesUp(source.message.id, owner, ::present)) {
            preparing.value = false
            return true
        }
        val job = appScope.launch {
            val prepared = messages.prepare(source, owner)
            if (account.current() == owner) links.settle(prepared, source, owner, { again(source, owner) }, ::present) else prepared.discard()
        }
        preparation = job
        if (account.current() != owner) job.cancel()
        job.invokeOnCompletion { preparing.value = false }
        return true
    }

    /** Un message arrêté par une coupure se refige en entier, son portillon relu, quand vient son tour. */
    private fun again(source: KernelKeptSource, owner: String) {
        appScope.launch(start = CoroutineStart.UNDISPATCHED) { atItsTurn(owner) { start(source, owner) } }
    }

    override fun gesture(): (List<KernelKeepRequest>) -> Unit {
        val owner = account.current()
        return { requests -> if (owner != null && account.current() == owner) keep(requests) else release(requests) }
    }

    private fun release(requests: List<KernelKeepRequest>) = requests.forEach { it.release() }

    /** Un refus garde les fichiers du lot tant qu'un nouvel essai est offert ; le premier des deux gestes les prend, une fois. */
    private fun refuse(
        refused: KernelKeepPreparation.Outcome.Refused,
        requests: List<KernelKeepRequest>,
        owner: String?,
        fetch: suspend (KernelKeepRequest) -> KernelKeepFetch,
    ) {
        val lot = RefusedLot(requests)
        synchronized(lock) { refusedLots += lot }
        announcer.refused(refused.reason, refused.name, forget = { if (settle(lot)) release(requests) }) {
            if (settle(lot)) appScope.launch(start = CoroutineStart.UNDISPATCHED) { resume(requests, owner, fetch) }
        }
        if (account.current() != owner && settle(lot)) release(requests)
    }

    private suspend fun resume(requests: List<KernelKeepRequest>, owner: String?, fetch: suspend (KernelKeepRequest) -> KernelKeepFetch) {
        if (!atItsTurn(owner) { prepare(requests, fetch) }) release(requests)
    }

    /** Un nouvel essai demandé pendant qu'une autre garde lit ses médias attend son tour ; le compte sorti ou le Kernel fermé, il s'oublie. */
    private suspend fun atItsTurn(owner: String?, start: () -> Boolean): Boolean {
        val asked = closings.value
        while (account.current() == owner && isAvailable.value && closings.value == asked) {
            if (start()) return true
            combine(preparing, closings) { busy, closed -> !busy || closed != asked }.first { it }
        }
        return false
    }

    private fun settle(lot: RefusedLot): Boolean = synchronized(lock) { refusedLots.remove(lot) }

    /**
     * Ce qu'une autre app partage vers Meeshy (#26192) : ses fichiers déjà copiés, puis son texte ou son lien en document.
     * `true` si la garde part ; [isPreparing] retombe quand tout est lu — l'hôte peut alors effacer les copies.
     */
    fun keepShared(files: List<KernelSharedFile>, text: String?): Boolean {
        val shared = files.map { KernelSharedPiece.of(it) } + listOfNotNull(KernelSharedPiece.of(text))
        return prepare(shared.map { it.request }) { request -> shared.first { it.request === request }.read() }
    }

    private fun prepare(requests: List<KernelKeepRequest>, fetch: suspend (KernelKeepRequest) -> KernelKeepFetch): Boolean {
        if (requests.isEmpty() || !isAvailable.value) return false
        if (!preparing.compareAndSet(expect = false, update = true)) return false
        val owner = account.current()
        val refused = AtomicBoolean(false)
        val job = appScope.launch {
            val prepared = KernelKeepPreparation.prepare(requests, fetch, ::incoming)
            when {
                prepared is KernelKeepPreparation.Outcome.Ready -> route(KernelKeepBatch(prepared.items, owner))
                account.current() != owner -> Unit
                prepared is KernelKeepPreparation.Outcome.Refused -> {
                    refused.set(true)
                    refuse(prepared, requests, owner, fetch)
                }
            }
        }
        preparation = job
        if (account.current() != owner) job.cancel()
        job.invokeOnCompletion {
            if (!refused.get()) release(requests)
            preparing.value = false
        }
        return true
    }

    /** Où passe un lot (#25158, § 9.1) : gardé sans code, sans feuille, ou présenté à la feuille du code. */
    private suspend fun route(batch: KernelKeepBatch) {
        val owner = batch.owner
        if (owner == null || owner != account.current()) return KernelKeepRun.discard(batch.items)
        val items = deposits.startable(batch.items.filterNot { it.isReleased }, owner)
        if (items.isEmpty()) return
        val decision = try {
            router.decide(owner, KernelDepositLot.of(items))
        } catch (cancelled: CancellationException) {
            KernelKeepRun.discard(items)
            throw cancelled
        }
        when {
            account.current() != owner -> KernelKeepRun.discard(items)
            decision is KernelDepositDecision.Deposit -> deposits.deposit(items, owner, decision.pin, retry = resumerFor(owner), askCode = { present(KernelKeepBatch(it, owner)) })
            else -> present(KernelKeepBatch(items, owner))
        }
    }

    /**
     * Un lot qui demande le code : la feuille revient sur CES éléments, mêmes identifiants client.
     * Une feuille déjà à l'écran ne s'en voit pas empiler une seconde : le lot attend qu'elle parte, puis se présente. Un
     * lot en attente en accueille un autre ; aucun média ne se perd, et un média que la feuille tient ne se redemande pas.
     */
    fun present(batch: KernelKeepBatch) {
        if (batch.owner == null || batch.owner != account.current()) return KernelKeepRun.discard(batch.items)
        val presents = synchronized(lock) {
            pending?.takeIf { it.owner != batch.owner }?.let { KernelKeepRun.discard(it.items) }
            val waiting = pending?.takeIf { it.owner == batch.owner }?.items.orEmpty()
            val added = batch.items.filter { item -> (waiting + shown).none { it === item } }
            if (added.isEmpty()) return
            pending = KernelKeepBatch(waiting + added, batch.owner)
            !showing
        }
        if (presents) navigator.sheet()
    }

    /** Un message ou un lien qui demande le code : sa feuille se présente, après celle qui est à l'écran. */
    fun present(parcel: KernelKeptParcel, owner: String) {
        if (owner != account.current()) return parcel.draft.discard()
        val presents = synchronized(lock) {
            pendingLinks = pendingLinks + KernelKeepBatch(emptyList(), owner, parcel)
            !showing
        }
        if (presents) navigator.sheet()
    }

    /** La feuille prend le lot une fois : une seconde feuille (une route restaurée) ne le reprend pas, un autre compte non plus. */
    fun take(): KernelKeepBatch? = synchronized(lock) {
        showing = true
        val batch = pending ?: pendingLinks.firstOrNull()?.also { pendingLinks = pendingLinks.drop(1) }
        pending = null
        if (batch != null && batch.owner != account.current()) {
            KernelKeepRun.discard(batch.items)
            batch.parcel?.draft?.discard()
            return null
        }
        shown = batch?.items.orEmpty()
        batch
    }

    /** La feuille a remis ses médias à la garde : une garde arrêtée peut les redemander, même avant qu'elle ne parte. */
    fun sheetHandedOff() {
        synchronized(lock) { shown = emptyList() }
    }

    /** La feuille est partie : le lot qui l'attendait se présente. */
    fun sheetClosed() {
        val waits = synchronized(lock) {
            showing = false
            shown = emptyList()
            pending != null || pendingLinks.isNotEmpty()
        }
        if (waits) navigator.sheet()
    }

    /** Oublie le lot en attente ; celui que la feuille a pris est à elle. */
    private fun drop() {
        val dropped = synchronized(lock) {
            (listOfNotNull(pending) + pendingLinks).also {
                pending = null
                pendingLinks = emptyList()
            }
        }
        if (dropped.isEmpty()) return
        navigator.presented(KernelKeepNavigation.SHEET)
        dropped.forEach { batch -> batch.parcel?.draft?.discard() ?: retries.discard(batch.items, batch.owner) }
    }

    private fun incoming(source: KernelPlainSource, request: KernelKeepRequest, taken: Set<String>): KernelIncoming =
        KernelKeepIncoming.of(
            source, request,
            stamp = KernelKeepCapture.stamp(source, request) ?: labels.stamp(clock.now()),
            untitled = labels::untitled,
            thumbnail = thumbnails.make(source, source.mimeType(request)),
            taken = taken,
        )

    private companion object {
        /** Ce que `kernel:state` annonce quand le Kernel se ferme pour tous les appareils du compte. */
        val FORGETTING = setOf("locked", "destroyed")
    }
}
