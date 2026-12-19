package me.meeshy.app.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.e2ee.OwnDeviceCandidate
import me.meeshy.sdk.e2ee.OwnDeviceGeneration
import me.meeshy.sdk.e2ee.OwnDeviceLinkingProviding
import me.meeshy.sdk.e2ee.OwnDevicePairingCode
import me.meeshy.sdk.model.e2ee.OwnEncryptedDevice

/** Ce que ce téléphone pense d'un de mes appareils ; `null` ([DevicePairingUiState.trustOf]) : pas encore su. */
enum class DeviceTrust { THIS_DEVICE, APPROVED, PENDING }

sealed interface DevicePairingNotice {
    /** Ce code n'est celui d'aucun de mes appareils. */
    data object NoMatch : DevicePairingNotice

    /** Ce code est celui d'un autre de mes appareils que celui qu'on approuve. */
    data object OtherDevice : DevicePairingNotice

    data class Approved(val deviceId: Int) : DevicePairingNotice

    data object ActionFailed : DevicePairingNotice
}

data class DevicePairingUiState(
    /** `null` tant que ce téléphone n'a pas relu ses approbations : l'état d'un appareil ne se devine pas. */
    val approved: Set<OwnDeviceGeneration>? = null,
    val shownCode: OwnDevicePairingCode? = null,
    /** L'appareil désigné par le code lu, en attente du geste « Approuver ». */
    val pendingApproval: OwnDeviceCandidate? = null,
    val notice: DevicePairingNotice? = null,
    val busyDeviceId: Int? = null,
) {
    fun trustOf(device: OwnEncryptedDevice): DeviceTrust? = when {
        device.isCurrent -> DeviceTrust.THIS_DEVICE
        approved == null -> null
        OwnDeviceGeneration(device.deviceId, device.registrationId) in approved -> DeviceTrust.APPROVED
        else -> DeviceTrust.PENDING
    }
}

/**
 * Approuver mes autres appareils (#14617), miroir de `EncryptedDevicesViewModel` (iOS). Un code lu ne fait que DÉSIGNER un
 * appareil : seul [confirmApproval], sur la confirmation présentée, épingle une clé.
 */
@HiltViewModel
class DevicePairingViewModel @Inject constructor(private val linking: OwnDeviceLinkingProviding) : ViewModel() {

    private val _state = MutableStateFlow(DevicePairingUiState())
    val state: StateFlow<DevicePairingUiState> = _state.asStateFlow()

    /** Un code lu pendant qu'un autre est examiné n'est pas lu. */
    private var examining = false

    fun refresh() {
        viewModelScope.launch { reread() }
    }

    fun showCode(device: OwnEncryptedDevice) {
        act(device) {
            val code = linking.pairingCode(device.deviceId)
            _state.update { it.copy(shownCode = code.getOrNull(), notice = code.failureNotice()) }
        }
    }

    fun hideCode() {
        _state.update { it.copy(shownCode = null) }
    }

    /** Le texte lu. Ouvert depuis la fiche d'un appareil, le lecteur ne désigne que lui ([expectedDeviceId]). */
    fun scanned(payload: String, expectedDeviceId: Int?) {
        val current = _state.value
        if (examining || current.pendingApproval != null || current.notice != null) return
        examining = true
        viewModelScope.launch {
            val read = linking.candidate(payload)
            val candidate = read.getOrNull()
            _state.update {
                when {
                    read.isFailure -> it.copy(notice = DevicePairingNotice.ActionFailed)
                    candidate == null -> it.copy(notice = DevicePairingNotice.NoMatch)
                    expectedDeviceId != null && candidate.deviceId != expectedDeviceId -> it.copy(notice = DevicePairingNotice.OtherDevice)
                    else -> it.copy(pendingApproval = candidate)
                }
            }
            examining = false
        }
    }

    fun cancelApproval() {
        _state.update { it.copy(pendingApproval = null) }
    }

    /** Le geste « Approuver » : une confirmation annulée ou remplacée depuis n'approuve rien. */
    fun confirmApproval(presented: OwnDeviceCandidate) {
        if (_state.value.pendingApproval !== presented) return
        _state.update { it.copy(pendingApproval = null, busyDeviceId = presented.deviceId) }
        viewModelScope.launch {
            val approved = linking.approve(presented)
            _state.update { it.copy(notice = approved.failureNotice() ?: DevicePairingNotice.Approved(presented.deviceId)) }
            reread()
            _state.update { it.copy(busyDeviceId = null) }
        }
    }

    fun revoke(device: OwnEncryptedDevice) {
        act(device) {
            val revoked = linking.revoke(device.deviceId)
            _state.update { it.copy(notice = revoked.failureNotice()) }
            reread()
        }
    }

    fun dismissNotice() {
        _state.update { it.copy(notice = null) }
    }

    private fun act(device: OwnEncryptedDevice, action: suspend () -> Unit) {
        if (device.isCurrent || _state.value.busyDeviceId != null) return
        _state.update { it.copy(busyDeviceId = device.deviceId) }
        viewModelScope.launch {
            action()
            _state.update { it.copy(busyDeviceId = null) }
        }
    }

    /** Une relecture manquée garde ce qui était su : elle ne déclare personne approuvé ni refusé. */
    private suspend fun reread() {
        linking.approved().onSuccess { fresh -> _state.update { it.copy(approved = fresh) } }
    }

    private fun Result<*>.failureNotice(): DevicePairingNotice? = DevicePairingNotice.ActionFailed.takeIf { isFailure }
}
