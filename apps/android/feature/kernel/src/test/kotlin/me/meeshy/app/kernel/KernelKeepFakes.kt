package me.meeshy.app.kernel

import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.keep.KernelKeepIncoming
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.opaque.KernelOpaqueClient
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelDepositConversion
import me.meeshy.core.kernel.service.KernelDepositGrant
import me.meeshy.core.kernel.service.KernelDepositPair
import me.meeshy.core.kernel.service.KernelDepositServiceProviding
import me.meeshy.core.kernel.service.KernelDepositSettingReply
import me.meeshy.core.kernel.service.KernelDepositStarted
import me.meeshy.core.kernel.service.KernelDepositStatus
import me.meeshy.core.kernel.service.KernelDepositingServiceProviding
import me.meeshy.core.kernel.service.KernelSealedDeposit
import me.meeshy.core.kernel.service.KernelService
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.core.kernel.service.KernelUnconvertedDeposit
import me.meeshy.core.kernel.service.KernelUnlockStarted
import me.meeshy.core.kernel.service.KernelWrappedCategory
import me.meeshy.core.kernel.vault.KernelDepositor
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.sdk.model.security.InMemorySecureStore

internal const val KEEP_CODE = "246813"

/** Le compte de la session, qu'un témoin change ou déconnecte. */
internal class FakeKeepAccount(initial: String? = "me") : KernelKeepAccount {
    val state = MutableStateFlow(initial)
    override val owners: Flow<String?> = state

    override fun current(): String? = state.value
}

/** Ce que la garde dit, retenu pour les témoins ; [anything] ne compte que ses fins. */
internal class RecordingAnnouncer : KernelKeepAnnouncing {
    class Stop(val problem: KernelProblem?, val kept: Int, val total: Int, val retry: () -> Unit)

    val kept = CopyOnWriteArrayList<List<KernelIncoming>>()
    val stops = CopyOnWriteArrayList<Stop>()
    val refusals = CopyOnWriteArrayList<KernelKeepRefusal>()
    val retries = CopyOnWriteArrayList<() -> Unit>()
    val adds = AtomicInteger(0)

    override fun adding() {
        adds.incrementAndGet()
    }

    override fun kept(items: List<KernelIncoming>) {
        kept += items
    }

    override fun stopped(problem: KernelProblem?, kept: Int, total: Int, retry: () -> Unit) {
        stops += Stop(problem, kept, total, retry)
    }

    override fun refused(reason: KernelKeepRefusal, retry: () -> Unit) {
        refusals += reason
        retries += retry
    }

    val anything: Boolean get() = kept.isNotEmpty() || stops.isNotEmpty() || refusals.isNotEmpty()
}

internal object PlainLabels : KernelKeepLabels {
    override fun untitled(category: KernelCategory): String = "Photo"

    override fun stamp(epochMs: Long): String = "2026-12-18 09.41.07"
}

/** Les médias qu'un hôte montre, par adresse : ses octets, ou le refus qu'une lecture rendrait. */
internal class MapFetcher(private val bodies: Map<String, KernelKeepFetch>) : KernelKeepFetching {
    val reads = AtomicInteger(0)

    override suspend fun fetch(request: KernelKeepRequest): KernelKeepFetch {
        reads.incrementAndGet()
        return bodies[request.url] ?: KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
    }
}

/** Des lectures rendues dans l'ordre, une par appel ; [gate] retient chacune tant que le témoin ne la relâche pas. */
internal class SequenceFetcher(private val results: List<KernelKeepFetch>) : KernelKeepFetching {
    val gate = CompletableDeferred<Unit>().apply { complete(Unit) }
    val urls = CopyOnWriteArrayList<String>()

    override suspend fun fetch(request: KernelKeepRequest): KernelKeepFetch {
        val index = urls.size
        urls += request.url
        gate.await()
        return results.getOrElse(index) { results.last() }
    }
}

/** Une lecture que le témoin RETIENT : la garde reste en préparation tant qu'il ne relâche pas [gate]. */
internal class GatedFetcher(private val result: KernelKeepFetch) : KernelKeepFetching {
    val gate = CompletableDeferred<Unit>()
    val reads = AtomicInteger(0)

    override suspend fun fetch(request: KernelKeepRequest): KernelKeepFetch {
        reads.incrementAndGet()
        gate.await()
        return result
    }
}

internal object NoClient : KernelClientProviding {
    override suspend fun client(): KernelOpaqueClient? = null
}

/**
 * La passerelle de l'hôte, dont le dépôt d'un élément peut ÉCHOUER à partir du [failFrom]-ième, ou ATTENDRE ([hold]) :
 * la garde est alors en vol, et un témoin la coupe.
 */
internal class KeepGateway(
    val inner: HostGateway = HostGateway(),
    private val failFrom: Int = Int.MAX_VALUE,
) : KernelServiceProviding by inner {
    val created = CopyOnWriteArrayList<String>()
    val asked = AtomicInteger(0)
    /** Une requête partie ne se rappelle pas : l'annuler n'y change rien. */
    @Volatile var isDeaf = false
    @Volatile var hold: CompletableDeferred<Unit>? = null

    override suspend fun createItem(
        clientItemId: String,
        category: KernelCategory,
        encryptedManifest: String,
        wrappedDek: String,
        cipherSize: Long,
        partCount: Int,
        session: String,
    ): KernelService.CreatedItem {
        asked.incrementAndGet()
        if (isDeaf) withContext(NonCancellable) { hold?.await() } else hold?.await()
        if (created.size + 1 >= failFrom) throw KernelServiceError.Unavailable
        created += clientItemId
        return inner.createItem(clientItemId, category, encryptedManifest, wrappedDek, cipherSize, partCount, session)
    }
}

internal fun keepRequest(url: String, name: String? = null, mimeType: String? = null) =
    KernelKeepRequest(url = url, source = KernelKeepSource.CONVERSATION, name = name, mimeType = mimeType)

internal fun keptMedia(name: String, mimeType: String = "image/jpeg", size: Int = 32): KernelIncoming =
    KernelKeepIncoming.of(ByteArray(size) { it.toByte() }, keepRequest("https://cdn.meeshy.me/$name", name, mimeType), "stamp", { "Photo" })

/** Les épingles de l'appareil, en mémoire. */
internal fun memoryPins() = KernelDepositPins(InMemorySecureStore())

/** Une passerelle qui sait garder sans code (#25158) ; la clé d'un dossier ne s'y pose que lorsque [keyStored] se complète. */
internal class DepositKeepGateway(val inner: KeepGateway = KeepGateway()) : KernelServiceProviding by inner, KernelDepositServiceProviding {
    val keyStored = CompletableDeferred<Unit>()
    @Volatile var vaultId = VAULT_ID
    /** Posés, la relecture d'état ou le début d'un essai du code attend. */
    @Volatile var statusHold: CompletableDeferred<Unit>? = null
    @Volatile var unlockHold: CompletableDeferred<Unit>? = null
    val statuses = AtomicInteger(0)
    val unlocks = AtomicInteger(0)

    override suspend fun unlockStart(target: String, startLoginRequest: String, session: String?): KernelUnlockStarted {
        unlocks.incrementAndGet()
        unlockHold?.await()
        return inner.unlockStart(target, startLoginRequest, session)
    }

    override suspend fun status(): KernelStatus {
        statuses.incrementAndGet()
        statusHold?.await()
        val status = inner.status()
        return if (status.state == KernelStatus.State.ACTIVE) status.copy(vaultId = vaultId, deposit = KernelDepositStatus(available = true)) else status
    }

    override suspend fun setupFinish(registrationRecord: String, wrappedMasterKey: String, categories: List<KernelWrappedCategory>, origin: String?, epoch: Int?) =
        inner.setupFinish(registrationRecord, wrappedMasterKey, categories, origin, epoch).copy(deposit = KernelDepositGrant(VAULT_ID, epoch = 1))

    override suspend fun postDepositKey(folder: String, publicKey: String, sealedPrivateKey: String, session: String): KernelDepositPair {
        keyStored.await()
        return KernelDepositPair(folder, "key-$folder", publicKey, sealedPrivateKey)
    }

    override suspend fun putDepositSetting(requiresCode: Boolean, settingSeal: String, version: Int, session: String, origin: String) =
        KernelDepositSettingReply(requiresCode, settingSeal, version)

    override suspend fun unconvertedDeposits(after: String?, session: String): List<KernelUnconvertedDeposit> = emptyList()

    override suspend fun convertDeposits(items: List<KernelDepositConversion>, unreadable: List<String>, session: String) = Unit

    override suspend fun discardDeposits(ids: List<String>, session: String): List<String> = ids

    companion object {
        const val VAULT_ID = "0123456789abcdef01234567"
    }
}

/** Une passerelle qui ne garde pas sans code : l'appeler est une faute de la garde. */
internal object NoDeposits : KernelDepositingServiceProviding {
    override suspend fun startDeposit(deposit: KernelSealedDeposit): KernelDepositStarted = error("aucun ajout sans code ici")
    override suspend fun uploadDepositPart(itemId: String, index: Int, bytes: ByteArray, token: String) = error("aucun ajout sans code ici")
    override suspend fun commitDeposit(itemId: String, token: String) = error("aucun ajout sans code ici")
    override suspend fun abandonDeposit(itemId: String, token: String) = error("aucun ajout sans code ici")
}

/** La garde de toute l'application, câblée sur une passerelle et un compte de témoin. */
internal class KeepParts(
    val gateway: KernelServiceProviding,
    val appScope: CoroutineScope,
    val account: FakeKeepAccount = FakeKeepAccount(),
    val fetcher: KernelKeepFetching = MapFetcher(emptyMap()),
    val clients: KernelClientProviding = HostClients(),
    val pins: KernelDepositPins = memoryPins(),
    val stateEvents: KernelStateEvents = SilentStateEvents,
    val clock: KernelClock = SystemKernelClock(),
) {
    val announcer = RecordingAnnouncer()
    val navigator = KernelKeepNavigator()
    val router = KernelDepositRouter(gateway, pins, account, stateEvents, clock, appScope)
    val background = KernelBackgroundKeep(account, announcer, SilentStateEvents, StillForeground, appScope)
    val deposits = KernelBackgroundDeposit(
        KernelDepositor(gateway as? KernelDepositingServiceProviding ?: NoDeposits, clock::now), pins, account, announcer, background, appScope,
    )
    val coordinator = KernelKeepCoordinator(router, deposits, clients, account, fetcher, PlainLabels, announcer, navigator, clock, appScope)

    fun viewModel() = KernelKeepViewModel(
        gateway, clients, SilentStateEvents, StillForeground, coordinator, background, deposits, appScope, clock, pins, account,
    )
}
