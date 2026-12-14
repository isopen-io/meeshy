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
import me.meeshy.core.kernel.service.KernelServiceProviding

/**
 * L'entrée « My Kernel » de l'écran Sécurité : présente seulement quand ce build embarque le client OPAQUE ET que la
 * passerelle sert `/me/kernel` (miroir de `KernelEntryAvailability` d'iOS). Tant que rien n'est su, elle est absente :
 * une entrée qui paraît puis disparaît ferait sauter la page.
 */
@HiltViewModel
class KernelEntryViewModel @Inject constructor(
    private val service: KernelServiceProviding,
    private val clients: KernelClientProviding,
) : ViewModel() {

    private val mutableShown = MutableStateFlow(false)
    val isShown: StateFlow<Boolean> = mutableShown.asStateFlow()

    init {
        viewModelScope.launch { mutableShown.value = probe() }
    }

    private suspend fun probe(): Boolean {
        val hasClient = clients.client() != null
        if (!hasClient) return false
        val error = try {
            service.status()
            null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            error
        }
        return KernelEntryAvailability.isShown(KernelEntryAvailability.verdict(error), hasClient)
    }
}
