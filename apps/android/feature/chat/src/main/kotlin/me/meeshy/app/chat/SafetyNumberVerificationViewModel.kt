package me.meeshy.app.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.e2ee.libsignal.PeerSafetyNumbers
import me.meeshy.sdk.model.e2ee.SafetyNumberScreen

/**
 * L'écran du numéro de sécurité d'un contact (#12520, #24451), miroir de `SafetyNumberVerificationModel` (iOS). Toute la
 * règle vit dans [SafetyNumberScreen] ; ce modèle ne fait que suivre le coffre et lui remettre le code lu.
 */
@HiltViewModel
class SafetyNumberVerificationViewModel @Inject constructor(private val numbers: PeerSafetyNumbers) : ViewModel() {

    private val _screen = MutableStateFlow(SafetyNumberScreen())
    val screen: StateFlow<SafetyNumberScreen> = _screen.asStateFlow()

    private var peerUserId: String? = null
    private var following: Job? = null

    /** Suit les numéros de [peerUserId] ; un autre contact repart d'un écran vide. */
    fun follow(peerUserId: String) {
        if (this.peerUserId == peerUserId) return
        this.peerUserId = peerUserId
        following?.cancel()
        _screen.value = SafetyNumberScreen()
        following = viewModelScope.launch {
            numbers.numbers(peerUserId).collect { served -> _screen.update { it.read(served) } }
        }
    }

    /** Le texte d'un QR lu. Un code lu pendant une comparaison, ou sous un résultat encore affiché, n'est pas lu. */
    fun scanned(qrPayload: String) {
        val peer = peerUserId ?: return
        val before = _screen.value
        if (!before.acceptsScan || !_screen.compareAndSet(before, before.comparing())) return
        viewModelScope.launch {
            val scan = numbers.verify(peer, qrPayload)
            _screen.update { it.compared(scan) }
        }
    }

    fun dismissNotice() {
        _screen.update { it.noticeRead() }
    }
}
