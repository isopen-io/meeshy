package me.meeshy.app.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import me.meeshy.feature.settings.R
import me.meeshy.sdk.e2ee.OwnDevicePairingCode
import me.meeshy.sdk.model.e2ee.OwnEncryptedDevice
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyCodeCard
import me.meeshy.ui.component.kit.MeeshyCodeCardStyle
import me.meeshy.ui.component.kit.MeeshyCodeCardTilt
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Un de mes autres appareils (#14617, jumelle de `EncryptedDeviceSheet`, iOS), en deux sens : « Scanner son code » l'approuve
 * ICI ; « Montrer mon code » le laisse m'approuver LÀ-BAS.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun EncryptedDeviceSheet(
    device: OwnEncryptedDevice,
    state: DevicePairingUiState,
    onScan: () -> Unit,
    onShowCode: () -> Unit,
    onRevoke: () -> Unit,
    onDismiss: () -> Unit,
) {
    MeeshyModalSheet(onDismissRequest = onDismiss) {
        EncryptedDeviceSteps(device, state, onScan, onShowCode, onRevoke)
    }
}

@Composable
internal fun EncryptedDeviceSteps(
    device: OwnEncryptedDevice,
    state: DevicePairingUiState,
    onScan: () -> Unit,
    onShowCode: () -> Unit,
    onRevoke: () -> Unit,
) {
    val title = deviceTitle(device)
    val trust = state.trustOf(device)
    val isBusy = state.busyDeviceId != null
    var confirmsRevocation by rememberSaveable { mutableStateOf(false) }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, bottom = MeeshySpacing.xl),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xl),
    ) {
        PairingStep(
            number = 1,
            title = stringResource(R.string.device_pairing_read_title, title),
            text = if (trust == DeviceTrust.APPROVED) stringResource(R.string.device_pairing_read_done) else stringResource(R.string.device_pairing_read_text, title),
        ) {
            if (trust != DeviceTrust.APPROVED) {
                MeeshyButton(
                    title = stringResource(R.string.device_pairing_read_action),
                    onClick = onScan,
                    icon = MeeshyIcons.Camera,
                    width = MeeshyButtonWidth.Fill,
                    enabled = !isBusy,
                )
            }
        }
        PairingStep(
            number = 2,
            title = stringResource(R.string.device_pairing_show_title, title),
            text = stringResource(R.string.device_pairing_show_text, title),
        ) {
            val shown = state.shownCode?.takeIf { it.deviceId == device.deviceId }
            if (shown != null) {
                ShownPairingCode(shown)
            } else {
                MeeshyButton(
                    title = stringResource(R.string.device_pairing_show_action),
                    onClick = onShowCode,
                    icon = MeeshyIcons.QrCode,
                    kind = MeeshyButtonKind.Tinted,
                    width = MeeshyButtonWidth.Fill,
                    isPending = state.busyDeviceId == device.deviceId,
                    enabled = !isBusy,
                )
            }
        }
        if (trust == DeviceTrust.APPROVED) {
            MeeshyButton(
                title = stringResource(R.string.device_pairing_revoke),
                onClick = { confirmsRevocation = true },
                kind = MeeshyButtonKind.Text,
                width = MeeshyButtonWidth.Fill,
                isDestructive = true,
                enabled = !isBusy,
            )
        }
    }
    if (confirmsRevocation) {
        AlertDialog(
            onDismissRequest = { confirmsRevocation = false },
            title = { Text(stringResource(R.string.device_pairing_revoke_confirm, title)) },
            text = { Text(stringResource(R.string.device_pairing_revoke_message)) },
            confirmButton = {
                TextButton(onClick = { confirmsRevocation = false; onRevoke() }) {
                    Text(stringResource(R.string.device_pairing_revoke), color = MeeshyPalette.Error)
                }
            },
            dismissButton = { TextButton(onClick = { confirmsRevocation = false }) { Text(stringResource(R.string.encrypted_devices_cancel)) } },
        )
    }
}

@Composable
private fun PairingStep(number: Int, title: String, text: String, actions: @Composable ColumnScope.() -> Unit) {
    val label = stringResource(R.string.device_pairing_step_a11y, number, title)
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleMedium,
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier.semantics { heading(); contentDescription = label },
        )
        Text(text = text, style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textSecondary)
        actions()
    }
}

/** Le QR, seul à approuver, et ses 60 chiffres pour information : les comparer à l'œil n'approuve rien. */
@Composable
private fun ColumnScope.ShownPairingCode(code: OwnDevicePairingCode) {
    MeeshyCodeCard(
        payload = code.qrPayload,
        label = stringResource(R.string.device_pairing_code_qr_a11y),
        modifier = Modifier.fillMaxWidth(),
        style = MeeshyCodeCardStyle.Plain,
        tilt = MeeshyCodeCardTilt.None,
    )
    val digits = stringResource(R.string.device_pairing_code_digits_a11y, code.groups.joinToString(" "))
    Text(
        text = code.groups.chunked(DIGIT_GROUPS_PER_LINE).joinToString("\n") { it.joinToString("  ") },
        style = MaterialTheme.typography.bodyMedium,
        fontFamily = FontFamily.Monospace,
        textAlign = TextAlign.Center,
        color = MeeshyTheme.tokens.textPrimary,
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = digits },
    )
    Text(
        text = stringResource(R.string.device_pairing_code_digits_note),
        style = MaterialTheme.typography.bodySmall,
        color = MeeshyTheme.tokens.textMuted,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
    )
}

private const val DIGIT_GROUPS_PER_LINE = 4
