package me.meeshy.app.settings

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.settings.R
import me.meeshy.sdk.e2ee.OwnDeviceCandidate
import me.meeshy.sdk.model.e2ee.OwnEncryptedDevice

/** La confirmation de l'appareil NOMMÉ, puis ce que le geste a donné. Seul « Approuver » épingle une clé (#14617). */
@Composable
internal fun DevicePairingDialogs(
    state: DevicePairingUiState,
    devices: List<OwnEncryptedDevice>,
    onApprove: (OwnDeviceCandidate) -> Unit,
    onCancel: () -> Unit,
    onDismissNotice: () -> Unit,
) {
    state.pendingApproval?.let { pending ->
        AlertDialog(
            onDismissRequest = onCancel,
            title = { Text(stringResource(R.string.device_pairing_approve_title, nameOf(pending.deviceId, devices), pending.deviceId)) },
            text = { Text(approvalMessage(devices.firstOrNull { it.deviceId == pending.deviceId && it.registrationId == pending.registrationId })) },
            confirmButton = { TextButton(onClick = { onApprove(pending) }) { Text(stringResource(R.string.device_pairing_approve)) } },
            dismissButton = { TextButton(onClick = onCancel) { Text(stringResource(R.string.encrypted_devices_cancel)) } },
        )
    }
    state.notice?.let { notice ->
        AlertDialog(
            onDismissRequest = onDismissNotice,
            title = { Text(noticeTitle(notice, devices)) },
            text = { Text(stringResource(noticeMessage(notice))) },
            confirmButton = { TextButton(onClick = onDismissNotice) { Text(stringResource(R.string.encrypted_devices_ok)) } },
        )
    }
}

/**
 * Seul le NUMÉRO est garanti : il entre dans l'empreinte que le code a vérifiée. Le nom et la date viennent de la passerelle ;
 * ils aident à reconnaître l'appareil, ils ne le prouvent pas.
 */
@Composable
private fun approvalMessage(device: OwnEncryptedDevice?): String {
    val warning = stringResource(R.string.device_pairing_approve_message)
    if (device == null) return warning
    val date = deviceDate(device.enrolledAt, LocalConfiguration.current.locales[0])
    return stringResource(R.string.device_pairing_approve_enrolled, date) + "\n\n" + warning
}

@Composable
private fun nameOf(deviceId: Int, devices: List<OwnEncryptedDevice>): String =
    devices.firstOrNull { it.deviceId == deviceId }?.let { deviceTitle(it) } ?: stringResource(R.string.device_pairing_numbered, deviceId)

@Composable
private fun noticeTitle(notice: DevicePairingNotice, devices: List<OwnEncryptedDevice>): String = when (notice) {
    DevicePairingNotice.NoMatch -> stringResource(R.string.device_pairing_no_match_title)
    DevicePairingNotice.OtherDevice -> stringResource(R.string.device_pairing_other_device_title)
    is DevicePairingNotice.Approved -> stringResource(R.string.device_pairing_approved_title, nameOf(notice.deviceId, devices))
    DevicePairingNotice.ActionFailed -> stringResource(R.string.device_pairing_failed_title)
}

private fun noticeMessage(notice: DevicePairingNotice): Int = when (notice) {
    DevicePairingNotice.NoMatch -> R.string.device_pairing_no_match_message
    DevicePairingNotice.OtherDevice -> R.string.device_pairing_other_device_message
    is DevicePairingNotice.Approved -> R.string.device_pairing_approved_message
    DevicePairingNotice.ActionFailed -> R.string.device_pairing_failed_message
}
