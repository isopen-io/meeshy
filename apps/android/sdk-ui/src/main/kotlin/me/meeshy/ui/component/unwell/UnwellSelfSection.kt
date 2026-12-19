package me.meeshy.ui.component.unwell

import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.unwell.OwnUnwell
import me.meeshy.sdk.model.unwell.UnwellConsentView
import me.meeshy.sdk.model.unwell.UnwellGesture
import me.meeshy.sdk.unwell.UnwellConsentOutcome
import me.meeshy.sdk.unwell.UnwellGestureOutcome
import me.meeshy.sdk.unwell.UnwellSettingsGateway
import me.meeshy.ui.R
import me.meeshy.ui.component.battery.BatterySwitchRow

private val MinTouch = 48.dp

/**
 * « Prévenir mes Sangs si je ne me sens pas bien », dans MOI (#18749). Le geste d'abord — « Je ne me sens pas bien », un
 * tap, aucun texte ; puis « Ça va mieux » et « Tes Sangs sont prévenus depuis 14:10 ». Sans accord, le bouton OUVRE
 * l'accord : le texte dit ce qui part, à qui, combien de temps et comment l'arrêter, et l'interrupteur n'est jamais
 * pré-coché. Sous 15 ans, une phrase et aucun interrupteur actif. Optimiste, retour arrière et message sur un refus.
 */
@Composable
fun UnwellSelfSection(modifier: Modifier = Modifier) {
    val gateway = LocalUnwellSettings.current ?: return
    val consent by gateway.consent.collectAsStateWithLifecycle()
    val minor by gateway.minorRefused.collectAsStateWithLifecycle()
    val own by gateway.own.collectAsStateWithLifecycle()
    var consentOpen by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<UnwellConsentOutcome?>(null) }
    LaunchedEffect(gateway) { gateway.loadConsent() }
    val view = UnwellConsentView.of(consent, minor)
    val liveOwn = rememberLiveOwn(own)
    val gesture = UnwellGesture.of(view, liveOwn, System.currentTimeMillis())
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            stringResource(R.string.unwell_consent_title),
            style = MaterialTheme.typography.titleSmall,
            modifier = Modifier.semantics { heading() },
        )
        GesturePart(gateway, gesture, liveOwn, onOpenConsent = { consentOpen = true })
        if (consentOpen && gesture == UnwellGesture.OPEN_CONSENT) Notice(R.string.unwell_consent_first)
        ConsentPart(gateway, view, onRefusal = { refusal = it })
        when {
            view == UnwellConsentView.MINOR -> Notice(R.string.unwell_consent_minor)
            view == UnwellConsentView.STALE || refusal == UnwellConsentOutcome.STALE_VERSION -> Notice(R.string.unwell_consent_stale)
        }
    }
}

/** Mon état tant qu'il vit : il tombe de lui-même à son expiration, écran ouvert. */
@Composable
private fun rememberLiveOwn(own: OwnUnwell?): OwnUnwell? {
    val live by produceState(initialValue = own?.takeIf { it.isLive(System.currentTimeMillis()) }, own) {
        value = own?.takeIf { it.isLive(System.currentTimeMillis()) }
        val remaining = own?.let { it.expiresAtMillis - System.currentTimeMillis() }?.takeIf { it > 0 } ?: return@produceState
        delay(remaining)
        value = null
    }
    return live
}

@Composable
private fun GesturePart(gateway: UnwellSettingsGateway, gesture: UnwellGesture, own: OwnUnwell?, onOpenConsent: () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val failed = stringResource(R.string.unwell_failed)
    val busy = stringResource(R.string.unwell_busy)
    val toast: (UnwellGestureOutcome) -> Unit = { outcome ->
        when (outcome) {
            UnwellGestureOutcome.DONE -> Unit
            UnwellGestureOutcome.CONSENT_REQUIRED -> onOpenConsent()
            UnwellGestureOutcome.BUSY -> Toast.makeText(context, busy, Toast.LENGTH_SHORT).show()
            UnwellGestureOutcome.FAILED -> Toast.makeText(context, failed, Toast.LENGTH_SHORT).show()
        }
    }
    when (gesture) {
        UnwellGesture.BETTER -> {
            own?.let {
                Text(
                    stringResource(R.string.unwell_own_since, unwellClock(it.sinceMillis)),
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
            OutlinedButton(onClick = { scope.launch { toast(gateway.better()) } }, modifier = Modifier.fillMaxWidth().heightIn(min = MinTouch)) {
                Text(stringResource(R.string.unwell_better))
            }
        }
        UnwellGesture.DECLARE, UnwellGesture.OPEN_CONSENT -> {
            Button(
                onClick = { if (gesture == UnwellGesture.DECLARE) scope.launch { toast(gateway.declare()) } else onOpenConsent() },
                modifier = Modifier.fillMaxWidth().heightIn(min = MinTouch),
            ) {
                Text(stringResource(R.string.unwell_declare))
            }
        }
        UnwellGesture.NONE -> Unit
    }
}

@Composable
private fun ConsentPart(gateway: UnwellSettingsGateway, view: UnwellConsentView, onRefusal: (UnwellConsentOutcome?) -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val failed = stringResource(R.string.unwell_failed)
    val busy = stringResource(R.string.unwell_busy)
    ConsentText(R.string.unwell_consent_what)
    ConsentText(R.string.unwell_consent_never)
    ConsentText(R.string.unwell_consent_who)
    ConsentText(R.string.unwell_consent_exclude)
    ConsentText(R.string.unwell_consent_duration)
    ConsentText(R.string.unwell_consent_withdraw)
    BatterySwitchRow(
        title = stringResource(R.string.unwell_consent_title),
        hint = null,
        checked = view == UnwellConsentView.GRANTED,
        enabled = view != UnwellConsentView.UNKNOWN && view != UnwellConsentView.MINOR,
        onChange = { next ->
            onRefusal(null)
            scope.launch {
                val outcome = gateway.setConsent(next)
                onRefusal(outcome.takeIf { it == UnwellConsentOutcome.STALE_VERSION })
                when (outcome) {
                    UnwellConsentOutcome.BUSY -> Toast.makeText(context, busy, Toast.LENGTH_SHORT).show()
                    UnwellConsentOutcome.FAILED -> Toast.makeText(context, failed, Toast.LENGTH_SHORT).show()
                    else -> Unit
                }
            }
        },
    )
}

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
