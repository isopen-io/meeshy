package me.meeshy.app.kernel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.screen.KernelEntryAvailability
import me.meeshy.core.kernel.screen.KernelServed
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.sdk.net.ServedKernelMemory

/**
 * L'entrée « My Kernel » de l'écran Sécurité : présente seulement quand ce build embarque le client OPAQUE ET que la
 * passerelle sert `/me/kernel` (miroir de `KernelEntryAvailability` d'iOS). Un serveur déjà connu pour le servir la montre
 * aussitôt, hors ligne compris ([ServedKernelMemory], #23919) ; sa réponse revalide en silence, et une panne n'y change
 * rien. Tant que rien n'est su, elle est absente : une entrée qui paraît puis disparaît ferait sauter la page.
 */
@HiltViewModel
class KernelEntryViewModel @Inject constructor(
    private val service: KernelServiceProviding,
    private val clients: KernelClientProviding,
    private val memory: ServedKernelMemory,
) : ViewModel() {

    private val mutableShown = MutableStateFlow(false)
    val isShown: StateFlow<Boolean> = mutableShown.asStateFlow()

    init {
        viewModelScope.launch { resolve() }
    }

    private suspend fun resolve() {
        if (clients.client() == null) return
        mutableShown.value = memory.isServed()
        val served = probe()
        if (served == KernelServed.UNKNOWN) return
        memory.learn(served == KernelServed.SERVED)
        mutableShown.value = KernelEntryAvailability.isShown(served, hasClient = true)
    }

    private suspend fun probe(): KernelServed = KernelEntryAvailability.verdict(
        try {
            service.status()
            null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            error
        },
    )
}
