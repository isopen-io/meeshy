package me.meeshy.ui.component.callavailability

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
import androidx.compose.runtime.produceState
import androidx.compose.runtime.rememberCoroutineScope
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
import java.time.ZoneId
import kotlinx.coroutines.launch
import me.meeshy.sdk.callavailability.CallAvailabilityGestureOutcome
import me.meeshy.sdk.callavailability.CallAvailabilitySettingsGateway
import me.meeshy.sdk.model.callavailability.CallAvailabilityDuration
import me.meeshy.sdk.model.callavailability.CallAvailabilityGesture
import me.meeshy.sdk.model.callavailability.CallAvailabilityPresentation
import me.meeshy.sdk.model.callavailability.OwnCallAvailability
import me.meeshy.ui.R

private val MinTouch = 48.dp

/**
 * « Dispo pour un appel », dans MOI (#18743). Deux choix d'un tap — « 1 heure », « Ce soir » (jusqu'à minuit) ; une fois
 * posé, « Dispo jusqu'à 18:30 » et « Plus dispo ». Aucun accord global : le geste vaut accord. Mon statut est relu au
 * montage (`GET /me/call-availability`) pour refléter une pose faite sur un autre appareil. Optimiste, retour arrière et
 * message sur un refus.
 */
@Composable
fun CallAvailabilitySelfSection(modifier: Modifier = Modifier) {
    val gateway = LocalCallAvailabilitySettings.current ?: return
    val own by gateway.own.collectAsStateWithLifecycle()
    LaunchedEffect(gateway) { gateway.loadMine() }
    val liveOwn = rememberLiveOwn(own)
    val gesture = CallAvailabilityGesture.of(liveOwn, System.currentTimeMillis())
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            stringResource(R.string.call_availability_title),
            style = MaterialTheme.typography.titleSmall,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            stringResource(R.string.call_availability_who),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        GesturePart(gateway, gesture, liveOwn)
    }
}

/** Mon statut tant qu'il vit : il tombe de lui-même à `until`, écran ouvert. */
@Composable
private fun rememberLiveOwn(own: OwnCallAvailability?): OwnCallAvailability? {
    val live by produceState(initialValue = own?.takeIf { it.isLive(System.currentTimeMillis()) }, own) {
        value = own?.takeIf { it.isLive(System.currentTimeMillis()) }
        val remaining = own?.let { it.untilMillis - System.currentTimeMillis() }?.takeIf { it > 0 } ?: return@produceState
        delay(remaining)
        value = null
    }
    return live
}

@Composable
private fun GesturePart(gateway: CallAvailabilitySettingsGateway, gesture: CallAvailabilityGesture, own: OwnCallAvailability?) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val failed = stringResource(R.string.call_availability_failed)
    val busy = stringResource(R.string.call_availability_busy)
    val report: (CallAvailabilityGestureOutcome) -> Unit = { outcome ->
        when (outcome) {
            CallAvailabilityGestureOutcome.DONE -> Unit
            CallAvailabilityGestureOutcome.BUSY -> Toast.makeText(context, busy, Toast.LENGTH_SHORT).show()
            CallAvailabilityGestureOutcome.FAILED -> Toast.makeText(context, failed, Toast.LENGTH_SHORT).show()
        }
    }
    own?.let {
        Text(
            stringResource(R.string.call_availability_own_until, callAvailabilityClock(it.untilMillis)),
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        DurationButton(R.string.call_availability_hour, Modifier.weight(1f)) { scope.launch { report(gateway.set(CallAvailabilityDuration.HOUR)) } }
        if (CallAvailabilityPresentation.eveningOffered(System.currentTimeMillis(), ZoneId.systemDefault())) {
            DurationButton(R.string.call_availability_evening, Modifier.weight(1f)) { scope.launch { report(gateway.set(CallAvailabilityDuration.EVENING)) } }
        }
    }
    if (gesture == CallAvailabilityGesture.END) {
        OutlinedButton(onClick = { scope.launch { report(gateway.end()) } }, modifier = Modifier.fillMaxWidth().heightIn(min = MinTouch)) {
            Text(stringResource(R.string.call_availability_end))
        }
    }
}

@Composable
private fun DurationButton(label: Int, modifier: Modifier, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, modifier = modifier.heightIn(min = MinTouch)) {
        Text(stringResource(label))
    }
}
