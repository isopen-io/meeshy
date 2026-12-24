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
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.keep.KernelKeepRun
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
 * AVANT, ou changer de compte (#25158), c'est sortir du Kernel — clés effacées, session révoquée — et les médias lus
 * oublient leurs clés : le code du compte suivant n'ouvre pas ce lot.
 */
@HiltViewModel
class KernelKeepViewModel @Inject constructor(
    private val service: KernelServiceProviding,
    private val clients: KernelClientProviding,
    private val stateEvents: KernelStateEvents,
    private val foreground: KernelForeground,
    private val coordinator: KernelKeepCoordinator,
    private val background: KernelBackgroundKeep,
    private val deposits: KernelBackgroundDeposit,
    @KernelAppScope private val appScope: CoroutineScope,
    private val clock: KernelClock,
    private val pins: KernelDepositPins,
    private val account: KernelKeepAccount,
) : ViewModel() {

    private val batch = coordinator.take()
    private val mutableItems = MutableStateFlow(batch?.items.orEmpty())

    /** Ce que la feuille montre et gardera, pris UNE fois : une route restaurée sans lot se referme d'elle-même. */
    val items: StateFlow<List<KernelIncoming>> = mutableItems.asStateFlow()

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
            viewModelScope.launch { start(batch.owner) }
            viewModelScope.launch { account.owners.collect { if (it != batch.owner) accountChanged() } }
        }
    }

    /** Le lot n'est pas au compte suivant : la feuille se vide, donc se ferme. Une garde déjà remise s'arrête d'elle-même. */
    private fun accountChanged() {
        if (isHandedOff) return
        leave()
        KernelKeepRun.discard(items.value)
        mutableItems.value = emptyList()
    }

    private suspend fun start(owner: String?) {
        val client = clients.client() ?: return run { mutableHost.value = KernelHost.Unavailable }
        // Le client se charge lentement : le compte a pu changer, et l'épingle du premier ne suit pas le Kernel du suivant.
        if (isLeaving || account.current() != owner) return
        val vault = KernelVault(service, client, appScope, clock = clock::now, depositPins = pins.of(owner) { account.current() == owner }, isPanel = false)
        mutableHost.value = KernelHost.Ready(vault)
        stopObserving = foreground.observe(
            onBackground = { if (!background.holds(vault)) vault.wentToBackground() },
            onForeground = vault::becameActive,
        )
        viewModelScope.launch { stateEvents.events.collect { if (!background.holds(vault)) vault.stateChanged(it) } }
        vault.refresh()
    }

    private val vault: KernelVault? get() = (host.value as? KernelHost.Ready)?.vault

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
        deposits.discard(listOf(item))
        return false
    }

    /**
     * Le Kernel est lisible pour tout le lot : la garde part en arrière-plan, une seule fois, et la feuille peut se
     * fermer (`true`). « Réessayer » d'une garde arrêtée rouvre une feuille sur ce qui reste, sous les mêmes instances.
     */
    fun handOff(): Boolean {
        val vault = vault ?: return false
        val owner = batch?.owner
        if (isHandedOff || isLeaving || account.current() != owner) return false
        isHandedOff = true
        coordinator.sheetHandedOff()
        background.keep(items.value, owner, from = 0, vault = vault, retry = coordinator.resumer)
        return true
    }

    fun retry() {
        viewModelScope.launch { vault?.refresh() }
    }

    suspend fun pauseElapsed() {
        vault?.pauseElapsed()
    }

    suspend fun destroy(accountPassword: String): Boolean = vault?.destroy(accountPassword) ?: false

    suspend fun create(code: String): KernelCreateOutcome = vault?.create(code) ?: KernelCreateOutcome.FAILED

    /**
     * Ouvrir pour GARDER ne précharge pas les Récents : on ne parcourt rien (`kernelUnlockIsForKeeping` d'iOS). Un code
     * parti se vérifie jusqu'au bout, même la feuille fermée : laissé en plan, ce serait une ouverture interrompue.
     */
    suspend fun unlock(code: String, category: KernelCategory?): KernelUnlockOutcome? = withContext(NonCancellable) {
        vault?.unlock(code, category, warmsRecents = false)
    }

    /** La croix, avant la garde : sortir, les clés s'effacent avant que la feuille ne parte. */
    fun leave() {
        isLeaving = true
        vault?.takeUnless(background::holds)?.leave()
    }

    /** La feuille a quitté la composition sans la croix (recréation de l'activité) : sortir, puis relire la porte. */
    fun screenLeft() {
        vault?.takeUnless(background::holds)?.screenLeft()
    }

    override fun onCleared() {
        stopObserving?.invoke()
        stopObserving = null
        vault?.takeUnless(background::holds)?.leave()
        if (!isHandedOff) deposits.discard(items.value)
        coordinator.sheetClosed()
        super.onCleared()
    }
}
