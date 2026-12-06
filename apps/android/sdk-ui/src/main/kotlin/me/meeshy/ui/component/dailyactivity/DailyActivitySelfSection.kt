package me.meeshy.ui.component.dailyactivity

import android.Manifest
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
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import me.meeshy.sdk.dailyactivity.DailyActivityConsentOutcome
import me.meeshy.sdk.dailyactivity.DailyActivitySettingsGateway
import me.meeshy.sdk.dailyactivity.DailyStepsReporting
import me.meeshy.sdk.dailyactivity.StepCounterSource
import me.meeshy.sdk.model.dailyactivity.DailyActivityConsentView
import me.meeshy.sdk.model.dailyactivity.DailyStepsPermissionRule
import me.meeshy.ui.R
import me.meeshy.ui.component.battery.BatterySwitchRow

/** Le podomètre de l'appareil, fourni à la racine ; absent, la section dit que rien ne part. */
val LocalStepCounterSource = staticCompositionLocalOf<StepCounterSource?> { null }

/** Le rapporteur, pour envoyer dès que l'autorisation est donnée ; absent, le prochain passage au premier plan s'en charge. */
val LocalDailyStepsReporting = staticCompositionLocalOf<DailyStepsReporting?> { null }

/**
 * « Partager mes pas du jour », dans MOI (#18750). Le texte dit ce qui part (pas et distance du jour, arrondis), à qui
 * (tous tes Sangs, présents et à venir, chacun excluable), combien de temps (la journée, rien au-delà), que le serveur les
 * voit, et comment arrêter. L'interrupteur n'est jamais pré-coché ; sous 15 ans, une phrase et aucun interrupteur actif ;
 * texte périmé, il se redemande. L'autorisation « Activité physique » se demande à l'ACTIVATION, jamais au démarrage.
 * Optimiste, retour arrière et message sur un refus.
 */
@Composable
fun DailyActivitySelfSection(modifier: Modifier = Modifier) {
    val gateway = LocalDailyActivitySettings.current ?: return
    val source = LocalStepCounterSource.current
    val consent by gateway.consent.collectAsStateWithLifecycle()
    val minor by gateway.minorRefused.collectAsStateWithLifecycle()
    var refusal by remember { mutableStateOf<DailyActivityConsentOutcome?>(null) }
    var permissionDenied by remember { mutableStateOf(false) }
    LaunchedEffect(gateway) { gateway.loadConsent() }
    val view = DailyActivityConsentView.of(consent, minor)
    val askPermission = rememberStepsPermissionRequest(source, onDenied = { permissionDenied = true })
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            stringResource(R.string.daily_activity_consent_title),
            style = MaterialTheme.typography.titleSmall,
            modifier = Modifier.semantics { heading() },
        )
        ConsentText(R.string.daily_activity_consent_what)
        ConsentText(R.string.daily_activity_consent_rounding)
        ConsentText(R.string.daily_activity_consent_who)
        ConsentText(R.string.daily_activity_consent_exclude)
        ConsentText(R.string.daily_activity_consent_duration)
        ConsentText(R.string.daily_activity_consent_server)
        ConsentText(R.string.daily_activity_consent_device)
        ConsentText(R.string.daily_activity_consent_withdraw)
        if (source?.available != true) ConsentText(R.string.daily_activity_unavailable)
        ConsentSwitch(gateway, view, onOutcome = { outcome, granted ->
            refusal = outcome.takeIf { it == DailyActivityConsentOutcome.STALE_VERSION }
            if (granted && outcome == DailyActivityConsentOutcome.ACCEPTED) askPermission()
        })
        when {
            view == DailyActivityConsentView.MINOR -> Notice(R.string.daily_activity_consent_minor)
            view == DailyActivityConsentView.STALE || refusal == DailyActivityConsentOutcome.STALE_VERSION -> Notice(R.string.daily_activity_consent_stale)
            view == DailyActivityConsentView.GRANTED && source?.available == true && (permissionDenied || !source.permissionGranted()) ->
                Notice(R.string.daily_activity_permission)
        }
    }
}

@Composable
private fun ConsentSwitch(
    gateway: DailyActivitySettingsGateway,
    view: DailyActivityConsentView,
    onOutcome: (DailyActivityConsentOutcome, Boolean) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val failed = stringResource(R.string.daily_activity_failed)
    val busy = stringResource(R.string.daily_activity_busy)
    BatterySwitchRow(
        title = stringResource(R.string.daily_activity_consent_title),
        hint = null,
        checked = view == DailyActivityConsentView.GRANTED,
        enabled = view != DailyActivityConsentView.UNKNOWN && view != DailyActivityConsentView.MINOR,
        onChange = { next ->
            scope.launch {
                val outcome = gateway.setConsent(next)
                onOutcome(outcome, next)
                when (outcome) {
                    DailyActivityConsentOutcome.BUSY -> Toast.makeText(context, busy, Toast.LENGTH_SHORT).show()
                    DailyActivityConsentOutcome.FAILED -> Toast.makeText(context, failed, Toast.LENGTH_SHORT).show()
                    else -> Unit
                }
            }
        },
    )
}

/** Demande `ACTIVITY_RECOGNITION` quand la règle le veut ([DailyStepsPermissionRule]) ; accordée, la lecture part aussitôt. */
@Composable
private fun rememberStepsPermissionRequest(source: StepCounterSource?, onDenied: () -> Unit): () -> Unit {
    val context = LocalContext.current
    val reporting = LocalDailyStepsReporting.current
    val scope = rememberCoroutineScope()
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) scope.launch { runCatching { reporting?.report(foreground = true) } } else onDenied()
    }
    return remember(context, source, launcher, reporting) {
        {
            val granted = Build.VERSION.SDK_INT < DailyStepsPermissionRule.MIN_SDK_FOR_PERMISSION ||
                ContextCompat.checkSelfPermission(context, ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED
            val needed = DailyStepsPermissionRule.shouldRequest(
                sdkInt = Build.VERSION.SDK_INT,
                granted = granted,
                sensorAvailable = source?.available == true,
                activatingConsent = true,
            )
            if (needed) launcher.launch(ACTIVITY_RECOGNITION) else scope.launch { runCatching { reporting?.report(foreground = true) } }
        }
    }
}

private const val ACTIVITY_RECOGNITION = Manifest.permission.ACTIVITY_RECOGNITION

@Composable
private fun ConsentText(res: Int) {
    Text(stringResource(res), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun Notice(res: Int) {
    Text(
        stringResource(res),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.error,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
    )
}
