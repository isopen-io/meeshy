package me.meeshy.app.settings

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.settings.R
import me.meeshy.ui.component.qr.QrScannerSheet
import me.meeshy.ui.component.qr.QrScannerTexts

/**
 * « Lire le code d'un appareil » (#14617) : le lecteur de QR du kit lit le code ; l'appareil désigné se confirme dans
 * [DevicePairingDialogs].
 */
@Composable
internal fun DeviceCodeScannerSheet(isPaused: Boolean, onRead: (String) -> Unit, onDismiss: () -> Unit) {
    QrScannerSheet(
        texts = QrScannerTexts(
            title = stringResource(R.string.device_pairing_scan),
            instruction = stringResource(R.string.device_pairing_scanner_instruction),
            cameraLabel = stringResource(R.string.device_pairing_scanner_camera_a11y),
            denied = stringResource(R.string.device_pairing_scanner_denied),
            noCamera = stringResource(R.string.device_pairing_scanner_no_camera),
            emulatorField = stringResource(R.string.device_pairing_scanner_emulator),
            emulatorSubmit = stringResource(R.string.device_pairing_scanner_emulator_submit),
        ),
        isPaused = isPaused,
        onRead = onRead,
        onDismiss = onDismiss,
    )
}
