package me.meeshy.app.settings

import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.PermissionNature
import me.meeshy.ui.component.permission.PermissionFlowHost
import me.meeshy.ui.component.permission.rememberPermissionFlow
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.component.qr.QrCameraView
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private enum class ScannerCamera { ASKING, READY, DENIED, MISSING }

/** « Lire le code d'un appareil » (#14617) : la caméra lit le QR ; l'appareil désigné se confirme dans [DevicePairingDialogs]. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DeviceCodeScannerSheet(isPaused: Boolean, onRead: (String) -> Unit, onDismiss: () -> Unit) {
    val permissions = rememberPermissionFlow()
    var camera by remember { mutableStateOf(ScannerCamera.ASKING) }
    LaunchedEffect(Unit) {
        camera = if (permissions.ensure(PermissionNature.CAMERA)) ScannerCamera.READY else ScannerCamera.DENIED
    }
    MeeshyModalSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, bottom = MeeshySpacing.xl),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
        ) {
            Text(
                text = stringResource(R.string.device_pairing_scan),
                style = MaterialTheme.typography.titleMedium,
                color = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier.semantics { heading() },
            )
            Text(
                text = stringResource(R.string.device_pairing_scanner_instruction),
                style = MaterialTheme.typography.bodyMedium,
                color = MeeshyTheme.tokens.textSecondary,
            )
            Box(
                modifier = Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(MeeshyRadius.lg)),
                contentAlignment = Alignment.Center,
            ) {
                ScannerFrame(camera, isPaused, onRead, onUnavailable = { camera = ScannerCamera.MISSING })
            }
            EmulatorCodeEntry(onRead)
        }
    }
    PermissionFlowHost(permissions)
}

@Composable
private fun ScannerFrame(camera: ScannerCamera, isPaused: Boolean, onRead: (String) -> Unit, onUnavailable: () -> Unit) {
    when (camera) {
        ScannerCamera.ASKING -> Unit
        ScannerCamera.READY -> {
            val label = stringResource(R.string.device_pairing_scanner_camera_a11y)
            QrCameraView(isPaused, onRead, onUnavailable, Modifier.fillMaxSize().semantics { contentDescription = label })
        }
        ScannerCamera.DENIED -> ScannerMessage(stringResource(R.string.device_pairing_scanner_denied))
        ScannerCamera.MISSING -> ScannerMessage(stringResource(R.string.device_pairing_scanner_no_camera))
    }
}

@Composable
private fun ScannerMessage(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodyMedium,
        color = MeeshyTheme.tokens.textSecondary,
        textAlign = TextAlign.Center,
        modifier = Modifier.padding(MeeshySpacing.lg),
    )
}

/** L'émulateur d'un build de débogage ne vise aucun écran : un champ y reçoit le texte du code, pour la recette (comme iOS). */
@Composable
private fun EmulatorCodeEntry(onRead: (String) -> Unit) {
    if (!LocalContext.current.isDebugEmulator()) return
    var text by remember { mutableStateOf("") }
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = text,
            onValueChange = { text = it },
            label = { Text(stringResource(R.string.device_pairing_scanner_emulator)) },
            singleLine = true,
            modifier = Modifier.weight(1f).testTag("e2ee.devices.scanner.emulator.field"),
        )
        TextButton(onClick = { onRead(text.trim()); text = "" }, modifier = Modifier.testTag("e2ee.devices.scanner.emulator.submit")) {
            Text(stringResource(R.string.device_pairing_scanner_emulator_submit))
        }
    }
}

private fun Context.isDebugEmulator(): Boolean =
    applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0 && Build.HARDWARE in setOf("ranchu", "goldfish")
