package me.meeshy.ui.component.qr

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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import me.meeshy.sdk.model.PermissionNature
import me.meeshy.ui.component.permission.PermissionFlowHost
import me.meeshy.ui.component.permission.rememberPermissionFlow
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Les textes d'un [QrScannerSheet], déjà résolus par l'hôte dans la langue de l'app. [instruction] nul : aucune phrase sous
 * le titre.
 */
public data class QrScannerTexts(
    val title: String,
    val instruction: String?,
    val cameraLabel: String,
    val denied: String,
    val noCamera: String,
    val emulatorField: String,
    val emulatorSubmit: String,
)

private enum class ScannerCamera { ASKING, READY, DENIED, MISSING }

/**
 * LE lecteur de QR de l'application : il demande la caméra, lit, et rend le texte de chaque code visé à [onRead]. Lier un
 * appareil (#14617) et vérifier un numéro de sécurité (#24451) montent le même, chacun avec ses [texts]. Sous [isPaused],
 * l'image continue et rien ne se lit.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun QrScannerSheet(texts: QrScannerTexts, isPaused: Boolean, onRead: (String) -> Unit, onDismiss: () -> Unit) {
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
                text = texts.title,
                style = MaterialTheme.typography.titleMedium,
                color = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier.semantics { heading() },
            )
            texts.instruction?.let {
                Text(text = it, style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textSecondary)
            }
            Box(
                modifier = Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(MeeshyRadius.lg)),
                contentAlignment = Alignment.Center,
            ) {
                ScannerFrame(texts, camera, isPaused, onRead, onUnavailable = { camera = ScannerCamera.MISSING })
            }
            EmulatorCodeEntry(texts, onRead)
        }
    }
    PermissionFlowHost(permissions)
}

@Composable
private fun ScannerFrame(
    texts: QrScannerTexts,
    camera: ScannerCamera,
    isPaused: Boolean,
    onRead: (String) -> Unit,
    onUnavailable: () -> Unit,
) {
    when (camera) {
        ScannerCamera.ASKING -> Unit
        ScannerCamera.READY ->
            QrCameraView(isPaused, onRead, onUnavailable, Modifier.fillMaxSize().semantics { contentDescription = texts.cameraLabel })
        ScannerCamera.DENIED -> ScannerMessage(texts.denied)
        ScannerCamera.MISSING -> ScannerMessage(texts.noCamera)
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
private fun EmulatorCodeEntry(texts: QrScannerTexts, onRead: (String) -> Unit) {
    if (!LocalContext.current.isDebugEmulator()) return
    var text by remember { mutableStateOf("") }
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = text,
            onValueChange = { text = it },
            label = { Text(texts.emulatorField) },
            singleLine = true,
            modifier = Modifier.weight(1f).testTag("e2ee.devices.scanner.emulator.field"),
        )
        TextButton(onClick = { onRead(text.trim()); text = "" }, modifier = Modifier.testTag("e2ee.devices.scanner.emulator.submit")) {
            Text(texts.emulatorSubmit)
        }
    }
}

private fun Context.isDebugEmulator(): Boolean =
    applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0 && Build.HARDWARE in setOf("ranchu", "goldfish")
