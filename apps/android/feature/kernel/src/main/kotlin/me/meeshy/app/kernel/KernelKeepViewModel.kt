package me.meeshy.app.kernel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.keep.KernelKeepRun
import me.meeshy.core.kernel.kept.KernelKeptSubject
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.core.kernel.vault.KernelVault

/**
 * La feuille G6 « Ajouter au Kernel » (#24445, miroir de `KernelKeepSheet` d'iOS) : le coffre vit le temps de la feuille,
 * comme pour My Kernel, jusqu'à ce qu'il soit lisible. Alors la garde part en arrière-plan AVEC lui ([handOff]) et ses
 * clés sont à elle : ni la fermeture, ni l'arrière-plan, ni un `kernel:state` ne passent plus par la feuille. Fermer
 * AVANT, c'est sortir du Kernel — clés effacées, session révoquée — et les médias lus oublient leurs clés.
 */
@HiltViewModel
class KernelKeepViewModel @Inject constructor(
    private val service: KernelServiceProviding,
    private val clients: KernelClientProviding,
    private val stateEvents: KernelStateEvents,
    private val foreground: KernelForeground,
    private val coordinator: KernelKeepCoordinator,
    private val background: KernelBackgroundKeep,
    private val retries: KernelKeepRetries,
    private val links: KernelKeptKeep,
    @KernelAppScope private val appScope: CoroutineScope,
    private val clock: KernelClock,
    private val pins: KernelDepositPins,
    private val account: KernelKeepAccount,
    private val position: KernelPositionSource = KernelPositionSource { null },
    private val password: KernelAccountPassword = KernelAccountPassword { null },
    private val chats: KernelChatShelf = KernelChatShelf.empty(),
) : ViewModel() {

    private val batch = coordinator.take()

    /** Le compte qui a demandé ce lot : lui seul le range, et lui seul ouvre un Kernel d'ici (#26073). */
    private val isMine: Boolean get() = account.current() == batch?.owner

    private val mutableItems = MutableStateFlow(batch?.items.orEmpty())

    /** Ce que la feuille montre et gardera, pris UNE fois : une route restaurée sans lot se referme d'elle-même. */
    val items: StateFlow<List<KernelIncoming>> = mutableItems.asStateFlow()

    private val parcel = batch?.parcel
    private val mutableSubject = MutableStateFlow(parcel?.subject)

    /** Le message (#26055) ou le lien (#26059) que la feuille gardera, à la place de médias. */
    val subject: StateFlow<KernelKeptSubject?> = mutableSubject.asStateFlow()

    /** La feuille se ferme : un code qui finit de se vérifier n'y garde plus rien. */
    private var isLeaving = false

    private val mutableHost = MutableStateFlow<KernelHost>(KernelHost.Probing)
    val host: StateFlow<KernelHost> = mutableHost.asStateFlow()

    private var stopObserving: (() -> Unit)? = null

    /** Remis à la garde en arrière-plan : le coffre et ses clés sont à elle, la feuille ne les touche plus. */
    var isHandedOff: Boolean = false
        private set

    init {
        if (batch != null) {
            viewModelScope.launch {
                account.owners.first { it != batch.owner }
                accountLeft()
            }
            viewModelScope.launch { start() }
        }
    }

    /** Un autre compte, ou plus aucun : ce qu'on gardait n'est pas à lui. La feuille, vide, se ferme d'elle-même. */
    private fun accountLeft() {
        if (isHandedOff || isLeaving) return
        isLeaving = true
        vault?.leave()
        KernelKeepRun.discard(items.value)
        parcel?.draft?.discard()
        coordinator.sheetHandedOff()
        mutableItems.value = emptyList()
        mutableSubject.value = null
    }

    private suspend fun start() {
        val client = clients.client() ?: return run { mutableHost.value = KernelHost.Unavailable }
        // Le client se charge lentement : le compte a pu changer, et l'épingle du premier ne suit pas le Kernel du suivant.
        if (isLeaving || !isMine) return
        val vault = KernelVault(service, client, appScope, clock = clock::now, depositPins = pins.of(batch?.owner, account), isPanel = false, lastPosition = position::lastKnown, preparePosition = position::prepare)
        mutableHost.value = KernelHost.Ready(vault)
        stopObserving = foreground.observe(
            onBackground = { if (!background.holds(vault)) vault.wentToBackground() },
            onForeground = vault::becameActive,
        )
        viewModelScope.launch { vault.state.map { it.phase }.distinctUntilChanged().collect(chats::phaseRead) }
        viewModelScope.launch { stateEvents.events.collect { if (!background.holds(vault)) vault.stateChanged(it) } }
        vault.refresh()
    }

    private val vault: KernelVault? get() = (host.value as? KernelHost.Ready)?.vault

    /** Le coffre, pour ce qui ouvre, crée ou efface : jamais sous un autre compte que celui du lot. */
    private val mine: KernelVault? get() = vault?.takeIf { isMine }

    /**
     * Retire [item] de l'ajout (#26100) ; l'original ne bouge pas. Rend `true` pour le DERNIER : la feuille se ferme alors
     * sans rien garder, et le montre jusqu'à ce qu'elle soit partie.
     */
    fun remove(item: KernelIncoming): Boolean {
        if (isHandedOff || isLeaving) return false
        val rest = items.value.filterNot { it === item }
        if (rest.size == items.value.size) return false
        if (rest.isEmpty()) return true
        mutableItems.value = rest
        retries.discard(listOf(item), batch?.owner)
        return false
    }

    /**
     * Le Kernel est lisible pour tout le lot : la garde part en arrière-plan, une seule fois, et la feuille peut se
     * fermer (`true`). « Réessayer » d'une garde arrêtée rouvre une feuille sur ce qui reste, sous les mêmes instances.
     */
    fun handOff(): Boolean {
        val vault = vault ?: return false
        if (isHandedOff || isLeaving || !isMine) return false
        isHandedOff = true
        coordinator.sheetHandedOff()
        val owner = batch?.owner
        if (parcel != null && owner != null) return true.also { links.keepOpened(parcel, vault, owner, coordinator::present) }
        background.keep(items.value, from = 0, vault = vault, owner = owner, retry = coordinator.resumerFor(owner))
        return true
    }

    fun retry() {
        viewModelScope.launch { vault?.refresh() }
    }

    suspend fun pauseElapsed() {
        vault?.pauseElapsed()
    }

    suspend fun destroy(accountPassword: String): Boolean = mine?.destroy(accountPassword) ?: false

    suspend fun accountHasPassword(): Boolean? = password.isSet()

    suspend fun create(code: String, kind: KernelCodeKind? = null): KernelCreateOutcome = mine?.create(code, kind) ?: KernelCreateOutcome.FAILED

    /**
     * Ouvrir pour GARDER ne précharge pas les Récents : on ne parcourt rien (`kernelUnlockIsForKeeping` d'iOS). Un code
     * parti se vérifie jusqu'au bout, même la feuille fermée : laissé en plan, ce serait une ouverture interrompue.
     */
    suspend fun unlock(code: String, category: KernelCategory?, lastTryAccepted: Boolean = false): KernelUnlockOutcome? = withContext(NonCancellable) {
        mine?.unlock(code, category, warmsRecents = false, lastTryAccepted)
    }

    /** La croix, avant la garde : sortir, les clés s'effacent avant que la feuille ne parte. */
    fun leave() {
        isLeaving = true
        vault?.takeUnless(background::holds)?.leave()
    }

    /** La feuille a quitté la composition sans la croix (recréation de l'activité) : sortir, puis relire la porte. */
    fun screenLeft(isRecreating: Boolean) {
        if (isLeaving) return
        vault?.takeUnless(background::holds)?.screenLeft(isRecreating)
    }

    override fun onCleared() {
        stopObserving?.invoke()
        stopObserving = null
        vault?.takeUnless(background::holds)?.leave()
        if (!isHandedOff) giveBack()
        coordinator.sheetClosed()
        super.onCleared()
    }

    private fun giveBack() {
        val owner = batch?.owner
        if (parcel != null && owner != null) return links.giveBack(parcel, owner, coordinator::present)
        retries.giveBack(items.value, owner, coordinator.resumerFor(owner))
    }
}
