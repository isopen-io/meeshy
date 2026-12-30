package me.meeshy.app.settings

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.conversation.AppForegroundSignal
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.model.lock.ConversationProtections
import me.meeshy.sdk.model.lock.LockPinEffect
import me.meeshy.sdk.model.lock.LockPinMode
import me.meeshy.sdk.model.lock.LockPinOracle
import me.meeshy.sdk.model.lock.LockPinReducer
import me.meeshy.sdk.model.lock.LockPinResult
import me.meeshy.sdk.model.lock.LockPinState

/**
 * Au repos, l'écran dit seulement si un code PIN principal existe. [protections] ne se remplit que ce code saisi : avant,
 * rien ne dit qu'un chat protégé ou un code de recherche existent (#26785).
 */
@Immutable
data class SecurityLockUiState(
    val hasMasterPin: Boolean = false,
    val prompt: LockPinState? = null,
    val protections: ConversationProtections? = null,
    /** « Supprimer » refusé par le coffre : un verrou en dépend encore. */
    val removalRefused: Boolean = false,
)

sealed interface SecurityLockUiEvent {
    /** « Gérer », ou « Configurer » tant qu'aucun code PIN principal n'existe. */
    data object Manage : SecurityLockUiEvent
    data object ChangeMasterPin : SecurityLockUiEvent
    data object UnlockAll : SecurityLockUiEvent
    data object RemoveMasterPin : SecurityLockUiEvent
    data class Digit(val digit: Int) : SecurityLockUiEvent
    data object Delete : SecurityLockUiEvent
    data object DismissPrompt : SecurityLockUiEvent
    data object CloseProtections : SecurityLockUiEvent
}

/**
 * **Une seule porte pour les codes et les protections des conversations** (#26785, miroir de `ConversationProtectionSheet`
 * d'iOS). La porte ne s'ouvre qu'au code PIN principal et se referme quand on quitte l'app ; chaque geste la relit.
 */
@HiltViewModel
class SecurityLockViewModel @Inject constructor(
    private val lockStore: ConversationLockStore,
    foreground: AppForegroundSignal = AppForegroundSignal(),
) : ViewModel() {

    private val reducer = LockPinReducer(object : LockPinOracle {
        override fun verifyMasterPin(pin: String): Boolean = lockStore.verifyMasterPin(pin)
        override fun verifyLock(conversationId: String, pin: String): Boolean = lockStore.verifyLock(conversationId, pin)
    })

    private data class Door(val prompt: LockPinState? = null, val isOpen: Boolean = false, val removalRefused: Boolean = false)

    private val door = MutableStateFlow(Door())

    private val protections: Flow<ConversationProtections> = combine(
        lockStore.shelterFlow,
        lockStore.lockCount,
        lockStore.asksProtectedCode,
    ) { shelter, locks, asksCode -> ConversationProtections(shelter.protectedIds.size, locks, asksCode) }

    val state: StateFlow<SecurityLockUiState> = combine(lockStore.masterPinConfigured, protections, door) { hasPin, behind, current ->
        SecurityLockUiState(hasPin, current.prompt, behind.takeIf { current.isOpen }, current.removalRefused)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), SecurityLockUiState(lockStore.hasMasterPin()))

    init {
        viewModelScope.launch { foreground.left.collect { close() } }
    }

    fun onEvent(event: SecurityLockUiEvent) {
        when (event) {
            SecurityLockUiEvent.Manage -> ask(if (lockStore.hasMasterPin()) LockPinMode.OPEN_PROTECTIONS else LockPinMode.SETUP_MASTER_PIN)
            // Le code vient d'être saisi : on ne redemande que le nouveau.
            SecurityLockUiEvent.ChangeMasterPin -> behindTheDoor { ask(LockPinMode.CHANGE_MASTER_PIN, step = 1) }
            SecurityLockUiEvent.UnlockAll -> behindTheDoor { lockStore.removeLocksOutsideKernel() }
            SecurityLockUiEvent.RemoveMasterPin -> behindTheDoor(::removeMasterPin)
            is SecurityLockUiEvent.Digit -> door.value.prompt?.let { apply(reducer.onDigit(it, event.digit)) }
            SecurityLockUiEvent.Delete -> door.update { it.copy(prompt = it.prompt?.let(reducer::onDelete)) }
            SecurityLockUiEvent.DismissPrompt -> door.update { it.copy(prompt = null) }
            SecurityLockUiEvent.CloseProtections -> close()
        }
    }

    fun setProtectedCode(code: String): Boolean = door.value.isOpen && lockStore.setProtectedCode(code)

    fun removeProtectedCode() = behindTheDoor { lockStore.removeProtectedCode() }

    private fun behindTheDoor(action: () -> Unit) {
        if (door.value.isOpen) action()
    }

    private fun ask(mode: LockPinMode, step: Int = 0) =
        door.update { it.copy(prompt = LockPinState(mode, conversationId = null, step = step), removalRefused = false) }

    private fun close() {
        door.value = Door()
    }

    private fun removeMasterPin() {
        lockStore.removeMasterPin()
        if (lockStore.hasMasterPin()) door.update { it.copy(removalRefused = true) } else close()
    }

    private fun apply(result: LockPinResult) {
        val opens = result.state.mode == LockPinMode.OPEN_PROTECTIONS && LockPinEffect.Completed in result.effects
        result.effects.forEach { effect -> if (effect is LockPinEffect.CommitMasterPin) lockStore.setMasterPin(effect.pin) }
        door.update {
            it.copy(prompt = result.state.takeUnless { LockPinEffect.Completed in result.effects }, isOpen = it.isOpen || opens)
        }
    }
}
