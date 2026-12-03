package me.meeshy.ui.component.sleep

import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.sleep.SleepStateValue
import me.meeshy.sdk.sleep.SleepConsentOutcome
import me.meeshy.sdk.sleep.SleepCorrectionOutcome
import me.meeshy.sdk.sleep.SleepReporting
import me.meeshy.sdk.sleep.SleepSettingsGateway
import me.meeshy.ui.R
import me.meeshy.ui.component.battery.BatterySwitchRow

/** Mon appareil qui déduit et rapporte mon sommeil (#18740), fourni à la racine ; absent, la correction ne s'affiche pas. */
val LocalSleepReporting = staticCompositionLocalOf<SleepReporting?> { null }

private val MinTouch = 48.dp

/**
 * « Partager mon sommeil », dans MOI (#18740) : l'accord GLOBAL, explicite, jamais coché par défaut. Le texte dit ce qui
 * part (dort / réveillé·e et depuis quand, déduit de la charge de nuit), à qui (les Proches et les Sangs à qui je
 * l'ouvre, un par un) et comment le retirer (couper ici, immédiat). Optimiste, retour arrière et message sur un refus ;
 * sous 15 ans, la phrase le dit. Une fois l'accord donné, la correction « Je dors » / « Je suis réveillé·e ».
 */
@Composable
fun SleepSharingSection(modifier: Modifier = Modifier) {
    val gateway = LocalSleepSettings.current ?: return
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val consent by gateway.consent.collectAsStateWithLifecycle()
    var refusal by remember { mutableStateOf<SleepConsentOutcome?>(null) }
    LaunchedEffect(gateway) { gateway.loadConsent() }
    val consented = consent?.isCurrent == true
    val failed = stringResource(R.string.sleep_consent_failed)
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            stringResource(R.string.sleep_consent_title),
            style = MaterialTheme.typography.titleSmall,
            modifier = Modifier.semantics { heading() },
        )
        ConsentText(R.string.sleep_consent_what)
        ConsentText(R.string.sleep_consent_who)
        ConsentText(R.string.sleep_consent_withdraw)
        BatterySwitchRow(
            title = stringResource(R.string.sleep_consent_title),
            hint = null,
            checked = consented,
            enabled = consent != null,
            onChange = { next ->
                refusal = null
                scope.launch {
                    val outcome = gateway.setConsent(next)
                    refusal = outcome.takeIf { it == SleepConsentOutcome.MINOR || it == SleepConsentOutcome.STALE_VERSION }
                    if (outcome == SleepConsentOutcome.FAILED) Toast.makeText(context, failed, Toast.LENGTH_SHORT).show()
                }
            },
        )
        refusal?.let { RefusalLine(it) }
        if (consented) SleepCorrection()
    }
}

@Composable
private fun ConsentText(res: Int) {
    Text(stringResource(res), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun RefusalLine(outcome: SleepConsentOutcome) {
    val res = if (outcome == SleepConsentOutcome.MINOR) R.string.sleep_consent_minor else R.string.sleep_consent_stale
    Text(
        stringResource(res),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.error,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
    )
}

/** La correction à la main : « Je dors » / « Je suis réveillé·e » (`source: 'manual'`), et mon dernier état dit. */
@Composable
private fun SleepCorrection() {
    val reporting = LocalSleepReporting.current ?: return
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val own by reporting.ownState.collectAsStateWithLifecycle()
    val failed = stringResource(R.string.sleep_correct_failed)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        own?.let { Text(sleepSinceText(it.state, it.sinceMillis), style = MaterialTheme.typography.bodyMedium) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SleepStateValue.entries.forEach { value ->
                OutlinedButton(
                    onClick = {
                        scope.launch {
                            if (reporting.correct(value) != SleepCorrectionOutcome.SENT) Toast.makeText(context, failed, Toast.LENGTH_SHORT).show()
                        }
                    },
                    enabled = own?.state != value,
                    modifier = Modifier.heightIn(min = MinTouch),
                ) {
                    Text(stringResource(value.correctionRes()))
                }
            }
        }
    }
}

private fun SleepStateValue.correctionRes(): Int = when (this) {
    SleepStateValue.ASLEEP -> R.string.sleep_correct_asleep
    SleepStateValue.AWAKE -> R.string.sleep_correct_awake
}
