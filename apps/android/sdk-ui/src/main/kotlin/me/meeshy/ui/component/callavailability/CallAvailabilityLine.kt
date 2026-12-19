package me.meeshy.ui.component.callavailability

import android.text.format.DateFormat
import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.time.ZoneId
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.callavailability.CallAvailabilityPersonSettings
import me.meeshy.sdk.callavailability.CallAvailabilitySettingsGateway
import me.meeshy.sdk.callavailability.CallAvailabilityStore
import me.meeshy.sdk.model.callavailability.CallAvailabilityPersonRules
import me.meeshy.sdk.model.callavailability.CallAvailabilityPresentation
import me.meeshy.sdk.model.callavailability.CallAvailabilityShareOutcome
import me.meeshy.sdk.model.callavailability.CallAvailabilityState
import me.meeshy.ui.R
import me.meeshy.ui.component.battery.BatterySwitchRow
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/** Le magasin des statuts « dispo pour un appel » servis (#18743), fourni à la racine (`MainActivity`). Absent : rien. */
val LocalCallAvailabilityStore = staticCompositionLocalOf<CallAvailabilityStore?> { null }

/** La pose, l'extinction et l'exclusion par personne, fournies à la racine ; absentes, rien ne s'affiche. */
val LocalCallAvailabilitySettings = staticCompositionLocalOf<CallAvailabilitySettingsGateway?> { null }

/** Où la section se pose : la fiche d'une personne, les infos d'une conversation directe, ou son profil. */
enum class CallAvailabilityPersonSurface { PERSON_FICHE, CONVERSATION_INFO, PROFILE }

/**
 * Le statut servi de [userId], lu AU PLUS BAS niveau. `null` sans état, TOUJOURS pour moi-même (mon statut vit dans
 * « Moi », jamais rangé avec ceux des autres), et dès que `until` passe — même écran ouvert. Cache d'abord.
 */
@Composable
fun rememberCallAvailability(userId: String?): CallAvailabilityState? {
    val store = LocalCallAvailabilityStore.current ?: return null
    if (!CallAvailabilityPersonRules.shows(userId, store.viewerId)) return null
    val flow = remember(store, userId) { store.stateOf(userId) }
    val initial = remember(store, userId) { userId?.let(store.roster.value.byUser::get) }
    val served by flow.collectAsStateWithLifecycle(initialValue = initial)
    val live by produceState(initialValue = served?.takeIf { it.isLive(System.currentTimeMillis()) }, served) {
        value = served?.takeIf { it.isLive(System.currentTimeMillis()) }
        val remaining = CallAvailabilityPresentation.visibleFor(served, System.currentTimeMillis()) ?: return@produceState
        delay(remaining)
        value = null
    }
    return live
}

/** L'heure de fin, au format de la langue de l'interface et du réglage 12 h / 24 h du système. */
@Composable
fun callAvailabilityClock(untilMillis: Long): String {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0]
    val pattern = remember(locale) {
        runCatching { DateFormat.getBestDateTimePattern(locale, if (DateFormat.is24HourFormat(context)) "Hm" else "hm") }.getOrNull()
    }
    return remember(untilMillis, locale, pattern) { CallAvailabilityPresentation.untilClock(untilMillis, ZoneId.systemDefault(), locale, pattern) }
}

/** L'en-tête déplié d'un direct : « Dispo pour un appel jusqu'à 18:30 », discret ; rien sans état. TalkBack dit qui. */
@Composable
fun CallAvailabilityHeadline(userId: String?, name: String, modifier: Modifier = Modifier) {
    val state = rememberCallAvailability(userId) ?: return
    val text = stringResource(R.string.call_availability_until, callAvailabilityClock(state.untilMillis))
    val spoken = stringResource(R.string.call_availability_a11y, name, text)
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(imageVector = MeeshyIcons.Call, contentDescription = null, tint = MeeshyTheme.tokens.textSecondary, modifier = Modifier.size(12.dp))
        Text(text = text, style = MaterialTheme.typography.labelSmall, color = MeeshyTheme.tokens.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** La ligne de la fiche et du profil : un téléphone sobre et « Dispo pour un appel jusqu'à 18:30 ». */
@Composable
fun CallAvailabilityUntilLine(state: CallAvailabilityState, name: String, modifier: Modifier = Modifier) {
    val text = stringResource(R.string.call_availability_until, callAvailabilityClock(state.untilMillis))
    val spoken = stringResource(R.string.call_availability_a11y, name, text)
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(imageVector = MeeshyIcons.Call, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
        Text(text, style = MaterialTheme.typography.titleSmall)
    }
}

/**
 * Le statut d'une personne (#18743) et — dans sa fiche et son profil, dès Ami — « Lui montrer quand je suis dispo pour un
 * appel », coché par défaut (c'est le GET qui le dit), sans accord global : le geste de la pose vaut accord. Optimiste ;
 * un `CALL_AVAILABILITY_BUSY` garde l'interrupteur (l'exclusion est déjà écrite) et invite à réessayer.
 */
@Composable
fun CallAvailabilityPersonSection(userId: String, name: String, surface: CallAvailabilityPersonSurface, modifier: Modifier = Modifier) {
    val state = rememberCallAvailability(userId)
    val gateway = LocalCallAvailabilitySettings.current
    val offersSharing = gateway != null && surface != CallAvailabilityPersonSurface.CONVERSATION_INFO
    if (state == null && !offersSharing) return
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        state?.let { CallAvailabilityUntilLine(it, name) }
        if (offersSharing && gateway != null) SharePart(userId = userId, gateway = gateway)
    }
}

@Composable
private fun SharePart(userId: String, gateway: CallAvailabilitySettingsGateway) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val failed = stringResource(R.string.call_availability_failed)
    val busy = stringResource(R.string.call_availability_busy)
    var settings by remember(userId) { mutableStateOf<CallAvailabilityPersonSettings?>(null) }
    LaunchedEffect(gateway, userId) { settings = gateway.personSettings(userId) }
    val loaded = settings ?: return
    if (!CallAvailabilityPersonRules.mayShare(loaded.level)) return
    BatterySwitchRow(
        title = stringResource(R.string.call_availability_share_person),
        hint = stringResource(R.string.call_availability_share_person_scope),
        checked = loaded.shared,
        enabled = true,
        onChange = { shared ->
            val before = loaded
            settings = loaded.copy(shared = shared)
            scope.launch {
                val outcome = gateway.setShared(userId, shared)
                if (!outcome.keepsSwitch) settings = before
                when (outcome) {
                    CallAvailabilityShareOutcome.BUSY -> Toast.makeText(context, busy, Toast.LENGTH_SHORT).show()
                    CallAvailabilityShareOutcome.FAILED -> Toast.makeText(context, failed, Toast.LENGTH_SHORT).show()
                    CallAvailabilityShareOutcome.SAVED -> Unit
                }
            }
        },
    )
}
