package me.meeshy.ui.component.dailyactivity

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
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.dailyactivity.DailyActivityPersonSettings
import me.meeshy.sdk.dailyactivity.DailyActivitySettingsGateway
import me.meeshy.sdk.dailyactivity.DailyActivityStore
import me.meeshy.sdk.model.dailyactivity.DailyActivityPersonRules
import me.meeshy.sdk.model.dailyactivity.DailyActivityPresentation
import me.meeshy.sdk.model.dailyactivity.DailyActivityShareOutcome
import me.meeshy.sdk.model.dailyactivity.DailyActivityState
import me.meeshy.ui.R
import me.meeshy.ui.component.battery.BatterySwitchRow
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/** Le magasin des pas du jour servis (#18750), fourni à la racine (`MainActivity`). Absent : rien n'est montré. */
val LocalDailyActivityStore = staticCompositionLocalOf<DailyActivityStore?> { null }

/** L'accord et le réglage par personne, fournis à la racine ; absents, rien ne s'affiche. */
val LocalDailyActivitySettings = staticCompositionLocalOf<DailyActivitySettingsGateway?> { null }

/** Où la section se pose : la fiche d'une personne, les infos d'une conversation directe, ou son profil. */
enum class DailyActivityPersonSurface { PERSON_FICHE, CONVERSATION_INFO, PROFILE }

/**
 * L'état servi de [userId], lu AU PLUS BAS niveau. `null` sans état, TOUJOURS pour moi-même, et dès que le jour de
 * l'émetteur est fini — même écran ouvert. Cache d'abord : le roster restauré se peint avant tout réseau.
 */
@Composable
fun rememberDailyActivity(userId: String?): DailyActivityState? {
    val store = LocalDailyActivityStore.current ?: return null
    if (!DailyActivityPersonRules.shows(userId, store.viewerId)) return null
    val flow = remember(store, userId) { store.stateOf(userId) }
    val initial = remember(store, userId) { userId?.let(store.roster.value.byUser::get) }
    val served by flow.collectAsStateWithLifecycle(initialValue = initial)
    val live by produceState(initialValue = served?.takeIf { it.isLive(System.currentTimeMillis()) }, served) {
        value = served?.takeIf { it.isLive(System.currentTimeMillis()) }
        val remaining = served?.let { it.visibleUntilMillis - System.currentTimeMillis() }?.takeIf { it > 0 } ?: return@produceState
        delay(remaining)
        value = null
    }
    return live
}

private data class DailyActivityWords(val shown: String, val spoken: String)

/** « 6 400 pas · 4,2 km aujourd'hui », et pour TalkBack « Awa a fait 6 400 pas aujourd'hui, 4,2 kilomètres ». */
@Composable
private fun dailyActivityWords(state: DailyActivityState, name: String): DailyActivityWords {
    val locale = LocalConfiguration.current.locales[0]
    val steps = remember(state.steps, locale) { DailyActivityPresentation.steps(state.steps, locale) }
    val distance = remember(state.distanceMeters, locale) { state.distanceMeters?.let { DailyActivityPresentation.kilometers(it, locale) } }
    if (distance == null) {
        return DailyActivityWords(
            shown = stringResource(R.string.daily_activity_today, steps),
            spoken = stringResource(R.string.daily_activity_spoken, name, steps),
        )
    }
    return DailyActivityWords(
        shown = stringResource(R.string.daily_activity_today_distance, steps, distance.number),
        spoken = stringResource(
            R.string.daily_activity_spoken_distance,
            name,
            steps,
            pluralStringResource(R.plurals.blood_distance_km_long, distance.pluralCount, distance.number),
        ),
    )
}

/** L'en-tête déplié d'un direct : « 6 400 pas aujourd'hui », discret ; rien sans état ou une fois le jour fini. */
@Composable
fun DailyActivityHeadline(userId: String?, name: String, modifier: Modifier = Modifier) {
    val state = rememberDailyActivity(userId) ?: return
    val words = dailyActivityWords(state, name)
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = words.spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(imageVector = MeeshyIcons.Walking, contentDescription = null, tint = MeeshyTheme.tokens.textSecondary, modifier = Modifier.size(12.dp))
        Text(
            text = words.shown,
            style = MaterialTheme.typography.labelSmall,
            color = MeeshyTheme.tokens.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** La ligne de la fiche et du profil : la silhouette qui marche et « 6 400 pas · 4,2 km aujourd'hui ». */
@Composable
fun DailyActivityTodayLine(state: DailyActivityState, name: String, modifier: Modifier = Modifier) {
    val words = dailyActivityWords(state, name)
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = words.spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(imageVector = MeeshyIcons.Walking, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
        Text(words.shown, style = MaterialTheme.typography.titleSmall)
    }
}

/**
 * Les pas du jour d'une personne (#18750) : son état, et — dans sa fiche et son profil, pour un Sang — « Partager mes pas
 * du jour avec {nom} ». Coché par défaut une fois l'accord GLOBAL donné (c'est le GET qui le dit) ; désactivé, avec la
 * phrase qui le dit, tant qu'il ne l'est pas. Optimiste avec retour arrière et message sur un refus.
 */
@Composable
fun DailyActivityPersonSection(userId: String, name: String, surface: DailyActivityPersonSurface, modifier: Modifier = Modifier) {
    val state = rememberDailyActivity(userId)
    val gateway = LocalDailyActivitySettings.current
    val offersSharing = gateway != null && surface != DailyActivityPersonSurface.CONVERSATION_INFO
    if (state == null && !offersSharing) return
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        state?.let { DailyActivityTodayLine(it, name) }
        if (offersSharing && gateway != null) SharePart(userId = userId, name = name, gateway = gateway)
    }
}

@Composable
private fun SharePart(userId: String, name: String, gateway: DailyActivitySettingsGateway) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val failed = stringResource(R.string.daily_activity_failed)
    val busy = stringResource(R.string.daily_activity_busy)
    var settings by remember(userId) { mutableStateOf<DailyActivityPersonSettings?>(null) }
    val consent by gateway.consent.collectAsStateWithLifecycle()
    LaunchedEffect(gateway, userId) {
        settings = gateway.personSettings(userId)
        if (gateway.consent.value == null) gateway.loadConsent()
    }
    val loaded = settings ?: return
    if (!DailyActivityPersonRules.mayShare(loaded.level)) return
    val consented = consent?.isCurrent == true
    BatterySwitchRow(
        title = stringResource(R.string.daily_activity_share_person, name),
        hint = if (consented) stringResource(R.string.daily_activity_share_person_scope) else stringResource(R.string.daily_activity_share_person_needs_consent),
        checked = DailyActivityPersonRules.checked(loaded.shared, consented),
        enabled = consented,
        onChange = { shared ->
            val before = loaded
            settings = loaded.copy(shared = shared)
            scope.launch {
                val outcome = gateway.setShared(userId, shared)
                if (!outcome.keepsSwitch) settings = before
                when (outcome) {
                    DailyActivityShareOutcome.BUSY -> Toast.makeText(context, busy, Toast.LENGTH_SHORT).show()
                    DailyActivityShareOutcome.FAILED -> Toast.makeText(context, failed, Toast.LENGTH_SHORT).show()
                    DailyActivityShareOutcome.SAVED -> Unit
                }
            }
        },
    )
}
