package me.meeshy.ui.component.sleep

import android.text.format.DateFormat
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
import androidx.compose.ui.graphics.vector.ImageVector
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
import me.meeshy.sdk.model.sleep.SleepPersonRules
import me.meeshy.sdk.model.sleep.SleepPresentation
import me.meeshy.sdk.model.sleep.SleepState
import me.meeshy.sdk.model.sleep.SleepStateValue
import me.meeshy.sdk.sleep.SleepPersonSettings
import me.meeshy.sdk.sleep.SleepSettingsGateway
import me.meeshy.sdk.sleep.SleepStore
import me.meeshy.ui.R
import me.meeshy.ui.component.battery.BatterySwitchRow
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/** Le magasin du sommeil de la session (#18740), fourni à la racine (`MainActivity`). Absent : rien n'est montré. */
val LocalSleepStore = staticCompositionLocalOf<SleepStore?> { null }

/** Les réglages du sommeil (accord global, partage par personne), fournis à la racine ; absents, rien ne s'affiche. */
val LocalSleepSettings = staticCompositionLocalOf<SleepSettingsGateway?> { null }

/** Où la section se pose : la fiche d'une personne, les infos d'une conversation directe, ou son profil. */
enum class SleepPersonSurface { PERSON_FICHE, CONVERSATION_INFO, PROFILE }

/**
 * L'état de sommeil de [userId], lu AU PLUS BAS niveau (seule la surface qui l'appelle se recompose). `null` sans état
 * servi, TOUJOURS pour moi-même, et dès que son expiration passe — même écran ouvert. Cache d'abord.
 */
@Composable
fun rememberSleep(userId: String?): SleepState? {
    val store = LocalSleepStore.current ?: return null
    if (!SleepPersonRules.shows(userId, store.viewerId)) return null
    val flow = remember(store, userId) { store.stateOf(userId) }
    val initial = remember(store, userId) { userId?.let(store.roster.value.byUser::get) }
    val served by flow.collectAsStateWithLifecycle(initialValue = initial)
    val live by produceState(initialValue = served?.takeIf { it.isLiveAt(System.currentTimeMillis()) }, served) {
        value = served?.takeIf { it.isLiveAt(System.currentTimeMillis()) }
        val remaining = SleepPresentation.visibleFor(served, System.currentTimeMillis()) ?: return@produceState
        delay(remaining)
        value = null
    }
    return live
}

/** L'heure du début, au format de la langue de l'interface et du réglage 12 h / 24 h du système. */
@Composable
fun sleepClock(sinceMillis: Long): String {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0]
    val pattern = remember(locale) {
        runCatching { DateFormat.getBestDateTimePattern(locale, if (DateFormat.is24HourFormat(context)) "Hm" else "hm") }.getOrNull()
    }
    return remember(sinceMillis, locale, pattern) { SleepPresentation.sinceClock(sinceMillis, ZoneId.systemDefault(), locale, pattern) }
}

/** « Dort depuis 23:40 » / « Réveillé·e depuis 7:05 ». */
@Composable
fun sleepSinceText(state: SleepStateValue, sinceMillis: Long): String {
    val clock = sleepClock(sinceMillis)
    return when (state) {
        SleepStateValue.ASLEEP -> stringResource(R.string.sleep_since_asleep, clock)
        SleepStateValue.AWAKE -> stringResource(R.string.sleep_since_awake, clock)
    }
}

private fun SleepStateValue.glyph(): ImageVector = when (this) {
    SleepStateValue.ASLEEP -> MeeshyIcons.BellOff
    SleepStateValue.AWAKE -> MeeshyIcons.Brightness
}

/** L'en-tête déplié d'un direct : « Dort depuis 23:40 », discret ; rien sans état. TalkBack dit qui. */
@Composable
fun SleepHeadline(userId: String?, name: String, modifier: Modifier = Modifier) {
    val state = rememberSleep(userId) ?: return
    val text = sleepSinceText(state.state, state.sinceMillis)
    val spoken = stringResource(R.string.sleep_a11y, name, text)
    Text(
        text = text,
        style = MaterialTheme.typography.labelSmall,
        color = MeeshyTheme.tokens.textSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier.semantics { contentDescription = spoken },
    )
}

/** La ligne de la fiche et du profil : le glyphe et « Dort depuis 23:40 ». */
@Composable
fun SleepSinceLine(state: SleepState, name: String, modifier: Modifier = Modifier) {
    val text = sleepSinceText(state.state, state.sinceMillis)
    val spoken = stringResource(R.string.sleep_a11y, name, text)
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(imageVector = state.state.glyph(), contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
        Text(text, style = MaterialTheme.typography.titleSmall)
    }
}

/**
 * Le sommeil d'une personne, à côté d'« en appel » (#18740) : son état, et — dans sa fiche et son profil, dès Proche —
 * « Partager mon sommeil avec {nom} ». Jamais pré-coché, au Proche comme au Sang ; désactivé, avec la phrase qui le dit,
 * tant que l'accord global n'est pas donné. Optimiste avec retour arrière sur un refus.
 */
@Composable
fun SleepPersonSection(userId: String, name: String, surface: SleepPersonSurface, modifier: Modifier = Modifier) {
    val state = rememberSleep(userId)
    val gateway = LocalSleepSettings.current
    val offersSharing = gateway != null && surface != SleepPersonSurface.CONVERSATION_INFO
    if (state == null && !offersSharing) return
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        state?.let { SleepSinceLine(it, name) }
        if (offersSharing && gateway != null) SharePart(userId = userId, name = name, gateway = gateway)
    }
}

@Composable
private fun SharePart(userId: String, name: String, gateway: SleepSettingsGateway) {
    val scope = rememberCoroutineScope()
    var settings by remember(userId) { mutableStateOf<SleepPersonSettings?>(null) }
    val consent by gateway.consent.collectAsStateWithLifecycle()
    LaunchedEffect(gateway, userId) {
        settings = gateway.personSettings(userId)
        if (gateway.consent.value == null) gateway.loadConsent()
    }
    val loaded = settings ?: return
    if (!SleepPersonRules.mayShare(loaded.level)) return
    val consented = consent?.isCurrent == true
    BatterySwitchRow(
        title = stringResource(R.string.sleep_share_person, name),
        hint = if (consented) stringResource(R.string.sleep_share_person_scope) else stringResource(R.string.sleep_share_person_needs_consent),
        checked = SleepPersonRules.checked(loaded.shared, consented),
        enabled = consented,
        onChange = { shared ->
            val before = loaded
            settings = loaded.copy(shared = shared)
            scope.launch { if (!gateway.setShared(userId, shared)) settings = before }
        },
    )
}
