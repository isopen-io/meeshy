package me.meeshy.ui.component.motion

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.motion.MotionPermissionRule
import me.meeshy.sdk.model.motion.MotionPersonRules
import me.meeshy.sdk.motion.MotionActivitySource
import me.meeshy.sdk.motion.MotionPersonSettings
import me.meeshy.sdk.motion.MotionSettingsGateway
import me.meeshy.ui.R
import me.meeshy.ui.component.battery.BatterySwitchRow

/** Les réglages du mode (coupure globale, accord par personne), fournis à la racine ; absents, rien ne s'affiche. */
val LocalMotionSettings = staticCompositionLocalOf<MotionSettingsGateway?> { null }

/** La lecture du mode sur l'appareil, fournie à la racine ; absente ou indisponible, aucune autorisation ne se demande. */
val LocalMotionActivitySource = staticCompositionLocalOf<MotionActivitySource?> { null }

/** Où la section se pose : la fiche d'une personne, les infos d'une conversation directe, ou son profil. */
enum class MotionPersonSurface { PERSON_FICHE, CONVERSATION_INFO, PROFILE }

/**
 * Le mode d'une personne, à côté de son sommeil (#18742) : son état, et — dans sa fiche et son profil, au Sang seulement —
 * « Partager mon mode de déplacement avec {nom} ». Jamais pré-coché ; désactivé, avec la phrase qui le dit, quand la
 * coupure globale est active. Optimiste, retour arrière et message sur un refus. Ouvrir le partage à quelqu'un est le seul
 * moment où l'autorisation de lire l'activité se demande (Android 10+), si l'appareil sait la lire.
 */
@Composable
fun MotionPersonSection(userId: String, name: String, surface: MotionPersonSurface, modifier: Modifier = Modifier) {
    val state = rememberMotion(userId)
    val gateway = LocalMotionSettings.current
    val offersSharing = gateway != null && surface != MotionPersonSurface.CONVERSATION_INFO
    if (state == null && !offersSharing) return
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        state?.let { MotionSinceLine(it, name) }
        if (offersSharing && gateway != null) SharePart(userId = userId, name = name, gateway = gateway)
    }
}

@Composable
private fun SharePart(userId: String, name: String, gateway: MotionSettingsGateway) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val askPermission = rememberActivityPermissionRequest()
    var settings by remember(userId) { mutableStateOf<MotionPersonSettings?>(null) }
    val sharing by gateway.sharingEnabled.collectAsStateWithLifecycle()
    LaunchedEffect(gateway, userId) {
        settings = gateway.personSettings(userId)
        if (gateway.sharingEnabled.value == null) gateway.loadSharing()
    }
    val loaded = settings ?: return
    if (!MotionPersonRules.mayShare(loaded.level)) return
    val globalOn = sharing != false
    val failed = stringResource(R.string.motion_share_failed)
    BatterySwitchRow(
        title = stringResource(R.string.motion_share_person, name),
        hint = if (globalOn) stringResource(R.string.motion_share_person_scope) else stringResource(R.string.motion_share_person_off),
        checked = MotionPersonRules.checked(loaded.shared, globalOn),
        enabled = globalOn,
        onChange = { shared ->
            val before = loaded
            settings = loaded.copy(shared = shared)
            scope.launch {
                if (!gateway.setShared(userId, shared)) {
                    settings = before
                    Toast.makeText(context, failed, Toast.LENGTH_SHORT).show()
                } else if (shared) {
                    askPermission()
                }
            }
        },
    )
}

/** Demande `ACTIVITY_RECOGNITION` quand la règle le veut ([MotionPermissionRule]) ; sinon ne fait rien. */
@Composable
private fun rememberActivityPermissionRequest(): () -> Unit {
    val context = LocalContext.current
    val source = LocalMotionActivitySource.current
    val sharing = LocalMotionSettings.current?.sharingEnabled
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted && sharing?.value == true) source?.start()
    }
    return remember(context, source, launcher) {
        {
            val needed = MotionPermissionRule.shouldRequest(
                sdkInt = Build.VERSION.SDK_INT,
                granted = activityPermissionGranted(context),
                readerAvailable = source?.available == true,
                sharingEnabled = sharing?.value == true,
                openingForSomeone = true,
            )
            if (needed) launcher.launch(ACTIVITY_RECOGNITION)
        }
    }
}

private const val ACTIVITY_RECOGNITION = Manifest.permission.ACTIVITY_RECOGNITION

/**
 * « Partager mon mode de déplacement », dans MOI (#18742) : la coupure GLOBALE. Le texte dit ce qui part (à pied, à vélo,
 * en voiture, en transport, immobile, et depuis quand, lu par le téléphone — jamais où), à qui (les seuls Sangs à qui je
 * l'ouvre, un par un) et comment l'arrêter (couper ici, immédiat). Optimiste, retour arrière et message sur un refus.
 * Quand l'appareil ne sait pas lire le mode, une phrase le dit : rien n'en part.
 */
@Composable
fun MotionSharingSection(modifier: Modifier = Modifier) {
    val gateway = LocalMotionSettings.current ?: return
    val source = LocalMotionActivitySource.current
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val enabled by gateway.sharingEnabled.collectAsStateWithLifecycle()
    LaunchedEffect(gateway) { gateway.loadSharing() }
    val failed = stringResource(R.string.motion_share_failed)
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            stringResource(R.string.motion_global_title),
            style = MaterialTheme.typography.titleSmall,
            modifier = Modifier.semantics { heading() },
        )
        ExplainText(R.string.motion_global_what)
        ExplainText(R.string.motion_global_source)
        ExplainText(R.string.motion_global_who)
        ExplainText(R.string.motion_global_withdraw)
        if (source?.available != true) ExplainText(R.string.motion_global_unavailable)
        MissingPermissionPart(source = source, sharingEnabled = enabled == true)
        BatterySwitchRow(
            title = stringResource(R.string.motion_global_title),
            hint = null,
            checked = enabled == true,
            enabled = enabled != null,
            onChange = { next ->
                scope.launch { if (!gateway.setSharing(next)) Toast.makeText(context, failed, Toast.LENGTH_SHORT).show() }
            },
        )
    }
}

/**
 * L'autorisation de lire l'activité manque alors que le partage est allumé (#21147) : refusée au moment d'ouvrir le
 * partage, ou retirée depuis les réglages du système. La phrase le dit, « Autoriser » la redemande ; relue à chaque retour
 * au premier plan, et accordée, la lecture part aussitôt.
 */
@Composable
private fun MissingPermissionPart(source: MotionActivitySource?, sharingEnabled: Boolean) {
    val context = LocalContext.current
    var granted by remember { mutableStateOf(activityPermissionGranted(context)) }
    LifecycleResumeEffect(context) {
        granted = activityPermissionGranted(context)
        onPauseOrDispose {}
    }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { accepted ->
        granted = accepted
        if (accepted && sharingEnabled) source?.start()
    }
    val missing = MotionPermissionRule.showsMissing(
        sdkInt = Build.VERSION.SDK_INT,
        granted = granted,
        readerAvailable = source?.available == true,
        sharingEnabled = sharingEnabled,
    )
    if (!missing) return
    Text(
        stringResource(R.string.motion_global_permission),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.error,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
    )
    TextButton(onClick = { launcher.launch(ACTIVITY_RECOGNITION) }) { Text(stringResource(R.string.motion_global_permission_action)) }
}

private fun activityPermissionGranted(context: Context): Boolean =
    Build.VERSION.SDK_INT < MotionPermissionRule.MIN_SDK_FOR_PERMISSION ||
        ContextCompat.checkSelfPermission(context, ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED

@Composable
private fun ExplainText(res: Int) {
    Text(stringResource(res), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}
