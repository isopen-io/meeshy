package me.meeshy.app.kernel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.KernelManifest
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.kept.KernelChatsAnswer
import me.meeshy.core.kernel.kept.KernelChatsDoor
import me.meeshy.core.kernel.kept.KernelChatsSource
import me.meeshy.core.kernel.kept.KernelKeptOrigin
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelUnlockLaw
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.vault.KernelAttemptsRead
import me.meeshy.core.kernel.vault.KernelCodedFolder
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.core.kernel.vault.KernelKeptContents
import me.meeshy.core.kernel.vault.KernelKeptEntry
import me.meeshy.core.kernel.vault.KernelKeptOpening
import me.meeshy.core.kernel.vault.KernelOpenVaults
import me.meeshy.core.kernel.vault.KernelOwnCodeRemoval
import me.meeshy.core.kernel.vault.KernelPickEvent
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelSeparateFolder
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.core.kernel.vault.KernelVault

/** Ce que l'écran tient : le sondage du client natif, un build qui ne l'embarque pas, ou le coffre prêt. */
sealed interface KernelHost {
    data object Probing : KernelHost
    data object Unavailable : KernelHost
    data class Ready(val vault: KernelVault) : KernelHost
}

/**
 * L'écran My Kernel (#23850) — miroir de `KernelSettingsSheet` + `KernelVaultModel` d'iOS : le coffre vit le temps
 * de l'écran. Le QUITTER, c'est SORTIR : les clés s'effacent sur-le-champ et la session serveur est révoquée sur
 * une portée qui survit à l'écran. L'APP en arrière-plan sort de même ; un `kernel:state` d'un autre appareil
 * verrouille.
 */
@HiltViewModel
class KernelViewModel @Inject constructor(
    private val service: KernelServiceProviding,
    private val clients: KernelClientProviding,
    private val stateEvents: KernelStateEvents,
    private val foreground: KernelForeground,
    @KernelAppScope private val appScope: CoroutineScope,
    private val clock: KernelClock,
    private val pins: KernelDepositPins,
    private val account: KernelKeepAccount,
    private val openVaults: KernelOpenVaults = KernelOpenVaults.process,
    private val position: KernelPositionSource = KernelPositionSource { null },
    private val password: KernelAccountPassword = KernelAccountPassword { null },
    private val bookmarks: KernelBookmarkSource = KernelBookmarkSource.None,
    private val chats: KernelChatsSource = KernelChatsSource.None,
    internal val shelf: KernelChatShelf = KernelChatShelf.empty(),
) : ViewModel() {

    private val mutableHost = MutableStateFlow<KernelHost>(KernelHost.Probing)
    val host: StateFlow<KernelHost> = mutableHost.asStateFlow()

    private var stopObserving: (() -> Unit)? = null

    /** Le compte dont [vault] est le coffre, et ce qui vit avec lui. */
    private var owner: String? = null
    private var life: Job? = null

    init {
        life = viewModelScope.launch { start() }
    }

    private suspend fun start(): Unit = coroutineScope {
        val client = clients.client() ?: return@coroutineScope run { mutableHost.value = KernelHost.Unavailable }
        val asking = account.current().also { owner = it }
        val vault = KernelVault(service, client, appScope, clock = clock::now, depositPins = pins.of(asking, account), openVaults = openVaults, elapsed = clock::elapsed, lastPosition = position::lastKnown, preparePosition = position::prepare)
        mutableHost.value = KernelHost.Ready(vault)
        stopObserving = foreground.observe(onBackground = { vault.wentToBackground() }, onForeground = vault::becameActive)
        launch { stateEvents.events.collect { vault.stateChanged(it) } }
        launch { expireGrace(vault) }
        launch { vault.state.map { it.phase }.distinctUntilChanged().collect(shelf::phaseRead) }
        vault.refresh()
    }

    /** Un dossier à code propre quitté reste lisible une minute ; passée, sa clé s'oublie sans fermer le coffre. */
    private suspend fun expireGrace(vault: KernelVault) {
        while (viewModelScope.isActive) {
            val wait = vault.graceLeftMs()?.coerceIn(GRACE_MIN_TICK_MS, GRACE_TICK_MS)
            delay(wait ?: GRACE_TICK_MS)
            vault.expireCategoryGrace()
        }
    }

    private val vault: KernelVault? get() = (host.value as? KernelHost.Ready)?.vault

    /** Le compte a pu changer depuis l'ouverture de l'écran : le coffre du premier se ferme alors, et celui du compte d'ici se lit. */
    fun retry() {
        if (vault == null || account.current() == owner) {
            viewModelScope.launch { vault?.refresh() }
            return
        }
        life?.cancel()
        stopObserving?.invoke()
        stopObserving = null
        vault?.leave()
        mutableHost.value = KernelHost.Probing
        life = viewModelScope.launch { start() }
    }

    /** N4 : l'échéance de la pause est passée ; le pavé revient, même hors ligne. */
    suspend fun pauseElapsed() {
        vault?.pauseElapsed()
    }

    /**
     * Cette écriture et les quatre suivantes vont au bout même si l'écran qui les attend part : le coffre les mène sur la
     * portée qui survit à l'écran. `viewModelScope` ne suffirait pas — fermer la feuille l'annule.
     */
    suspend fun destroy(accountPassword: String): Boolean = vault?.destroy(accountPassword) ?: false

    suspend fun changeVaultCode(code: String, kind: KernelCodeKind?): Boolean = vault?.changeVaultCode(code, kind) ?: false

    suspend fun setOwnCode(code: String, category: KernelCategory): Boolean = vault?.setOwnCode(code, category) ?: false

    suspend fun removeOwnCode(category: KernelCategory): Boolean = vault?.removeOwnCode(category) ?: false

    /** Un genre gardé mis à part (#26896), et de retour sous le code du Kernel. */
    suspend fun setKeptCode(code: String, folder: KernelSeparateFolder): Boolean = vault?.apart?.setCode(code, folder, readerLanguages()) ?: false

    suspend fun removeKeptCode(folder: KernelSeparateFolder): KernelOwnCodeRemoval =
        vault?.apart?.removeCode(folder) ?: KernelOwnCodeRemoval.Refused(KernelProblem.UNAVAILABLE)

    suspend fun setCodeOnAdd(required: Boolean): Boolean = vault?.deposits?.setRequiresCode(required) ?: false

    suspend fun setAlertPosition(enabled: Boolean): Boolean = vault?.setAlertPosition(enabled) ?: false

    suspend fun accountHasPassword(): Boolean? = password.isSet()

    suspend fun attempts(): KernelAttemptsRead = vault?.attempts() ?: KernelAttemptsRead.Failed(KernelProblem.UNAVAILABLE)

    suspend fun create(code: String, kind: KernelCodeKind?): KernelCreateOutcome = vault?.create(code, kind) ?: KernelCreateOutcome.FAILED

    internal suspend fun unlock(attempt: KernelCodeTry, category: KernelCategory?): KernelUnlockOutcome? =
        vault?.unlock(attempt.code, category, KernelUnlockLaw.warmsRecents(category), attempt.lastTryAccepted)

    /** Le code d'un genre gardé à part (#26896). */
    internal suspend fun unlockKept(attempt: KernelCodeTry, folder: KernelSeparateFolder): KernelUnlockOutcome? =
        vault?.unlock(attempt.code, lastTryAccepted = attempt.lastTryAccepted, kept = folder)

    /** Le code du Kernel, redonné pour un dossier dont le code est oublié (#26902). */
    internal suspend fun proveForgotten(attempt: KernelCodeTry, folder: KernelCodedFolder): KernelUnlockOutcome? =
        vault?.unlock(attempt.code, lastTryAccepted = attempt.lastTryAccepted, recover = folder)

    suspend fun decodeEverything() {
        vault?.library?.decodeEverything()
    }

    suspend fun loadMore(category: KernelCategory) {
        vault?.library?.loadEntries(category)
    }

    suspend fun content(entry: KernelEntry, progress: (Double) -> Unit): ByteArray? = vault?.read(entry, progress)

    fun delete(entries: List<KernelEntry>): Job = viewModelScope.launch {
        val library = vault?.library ?: return@launch
        entries.forEach { library.delete(it) }
    }

    /** Une lecture neuve à chaque ouverture : rien de ce qui est servi ne survit au Kernel fermé. */
    internal fun liveBookmarks(): KernelLiveBookmarks = KernelLiveBookmarks(bookmarks, clock::now)

    suspend fun reloadKept() {
        vault?.kept?.reload(readerLanguages())
    }

    suspend fun loadMoreKept() {
        vault?.kept?.loadMore()
    }

    suspend fun arriveKept(folder: KernelSeparateFolder) {
        vault?.apart?.arrive(folder, readerLanguages())
    }

    suspend fun readKept(folder: KernelSeparateFolder, fromStart: Boolean) {
        vault?.apart?.read(folder, fromStart, readerLanguages())
    }

    fun keptEntered(folder: KernelSeparateFolder) {
        vault?.apart?.entered(folder)
    }

    fun keptLeft(folder: KernelSeparateFolder) {
        vault?.apart?.left(folder)
    }

    fun deleteKept(entry: KernelKeptEntry): Job = viewModelScope.launch { vault?.kept?.delete(entry) }

    fun readerLanguages(): List<String> = account.readerLanguages()

    suspend fun openKept(entry: KernelKeptEntry): KernelKeptOpening? = vault?.kept?.open(entry)

    /** Les octets d'une pièce, en mémoire, ou pourquoi elle ne s'ouvre pas ici. */
    internal suspend fun keptBytes(contents: KernelKeptContents, piece: KernelKeptPiece, progress: (Double) -> Unit): KernelKeptBytes {
        val kept = vault?.kept ?: return KernelKeptBytes.Failed
        return KernelKeptBytes.read(piece.size) { sink -> kept.read(contents, piece, progress, sink) }
    }

    suspend fun chats(origin: KernelKeptOrigin): KernelChatsAnswer = KernelChatsDoor(chats).answer(origin)

    /** « Retirer les ajouts illisibles » d'un dossier (#25158) ; le coffre va au bout même l'écran parti. */
    suspend fun discardUnreadable(category: KernelCategory): Boolean = vault?.library?.discardUnreadable(category) ?: true

    /** Envoyer sans confirmation (#23822) : les tuiles paraissent tout de suite, sous leur nom montré ; le contenu arrive ensuite. */
    fun send(entries: List<KernelEntry>, decoded: Map<String, ByteArray>, nameOf: (KernelManifest) -> String, deliver: (KernelPickEvent) -> Unit): Job? =
        vault?.library?.send(entries, decoded, nameOf, deliver)

    fun categoryEntered(category: KernelCategory) {
        vault?.categoryEntered(category)
    }

    fun categoryLeft(category: KernelCategory) {
        vault?.categoryLeft(category)
    }

    fun clearError() {
        vault?.clearError()
    }

    /** « Sortir » : les clés s'effacent avant que l'écran ne parte. */
    fun leave() {
        vault?.leave()
        shelf.closed()
    }

    /** Sort du Kernel pour [open] : il est refermé avant que l'écran suivant ne paraisse. */
    fun leaveTo(open: () -> Unit) {
        leave()
        open()
    }

    /** L'écran a quitté la composition sans la croix (onglet, recréation de l'activité) : sortir, puis relire la porte. */
    fun screenLeft(isRecreating: Boolean) {
        vault?.screenLeft(isRecreating)
    }

    override fun onCleared() {
        stopObserving?.invoke()
        stopObserving = null
        vault?.leave()
        shelf.closed()
        super.onCleared()
    }

    private companion object {
        const val GRACE_TICK_MS = 1_000L
        const val GRACE_MIN_TICK_MS = 50L
    }
}
