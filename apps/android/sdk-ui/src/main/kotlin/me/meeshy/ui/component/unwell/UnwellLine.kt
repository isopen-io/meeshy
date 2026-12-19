package me.meeshy.ui.component.unwell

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
import me.meeshy.sdk.model.unwell.UnwellPersonRules
import me.meeshy.sdk.model.unwell.UnwellPresentation
import me.meeshy.sdk.model.unwell.UnwellShareOutcome
import me.meeshy.sdk.model.unwell.UnwellState
import me.meeshy.sdk.unwell.UnwellPersonSettings
import me.meeshy.sdk.unwell.UnwellSettingsGateway
import me.meeshy.sdk.unwell.UnwellStore
import me.meeshy.ui.R
import me.meeshy.ui.component.battery.BatterySwitchRow
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/** Le magasin des malaises servis (#18749), fourni à la racine (`MainActivity`). Absent : rien n'est montré. */
val LocalUnwellStore = staticCompositionLocalOf<UnwellStore?> { null }

/** L'accord, le geste et le réglage par personne, fournis à la racine ; absents, rien ne s'affiche. */
val LocalUnwellSettings = staticCompositionLocalOf<UnwellSettingsGateway?> { null }

/** Où la section se pose : la fiche d'une personne, les infos d'une conversation directe, ou son profil. */
enum class UnwellPersonSurface { PERSON_FICHE, CONVERSATION_INFO, PROFILE }

/**
 * L'état servi de [userId], lu AU PLUS BAS niveau. `null` sans état, TOUJOURS pour moi-même, et dès que son expiration
 * passe — même écran ouvert. Cache d'abord : le roster restauré se peint avant tout réseau.
 */
@Composable
fun rememberUnwell(userId: String?): UnwellState? {
    val store = LocalUnwellStore.current ?: return null
    if (!UnwellPersonRules.shows(userId, store.viewerId)) return null
    val flow = remember(store, userId) { store.stateOf(userId) }
    val initial = remember(store, userId) { userId?.let(store.roster.value.byUser::get) }
    val served by flow.collectAsStateWithLifecycle(initialValue = initial)
    val live by produceState(initialValue = served?.takeIf { it.isLive(System.currentTimeMillis()) }, served) {
        value = served?.takeIf { it.isLive(System.currentTimeMillis()) }
        val remaining = UnwellPresentation.visibleFor(served, System.currentTimeMillis()) ?: return@produceState
        delay(remaining)
        value = null
    }
    return live
}

/** L'heure du début, au format de la langue de l'interface et du réglage 12 h / 24 h du système. */
@Composable
fun unwellClock(sinceMillis: Long): String {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0]
    val pattern = remember(locale) {
        runCatching { DateFormat.getBestDateTimePattern(locale, if (DateFormat.is24HourFormat(context)) "Hm" else "hm") }.getOrNull()
    }
    return remember(sinceMillis, locale, pattern) { UnwellPresentation.sinceClock(sinceMillis, ZoneId.systemDefault(), locale, pattern) }
}

/** L'en-tête déplié d'un direct : « Ne se sent pas bien depuis 14:10 », discret ; rien sans état. TalkBack dit qui. */
@Composable
fun UnwellHeadline(userId: String?, name: String, modifier: Modifier = Modifier) {
    val state = rememberUnwell(userId) ?: return
    val text = stringResource(R.string.unwell_since, unwellClock(state.sinceMillis))
    val spoken = stringResource(R.string.unwell_a11y, name, text)
    Text(
        text = text,
        style = MaterialTheme.typography.labelSmall,
        color = MeeshyTheme.tokens.textSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier.semantics { contentDescription = spoken },
    )
}

/** La ligne de la fiche et du profil : un cœur sobre et « Ne se sent pas bien depuis 14:10 ». */
@Composable
fun UnwellSinceLine(state: UnwellState, name: String, modifier: Modifier = Modifier) {
    val text = stringResource(R.string.unwell_since, unwellClock(state.sinceMillis))
    val spoken = stringResource(R.string.unwell_a11y, name, text)
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(imageVector = MeeshyIcons.Heart, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
        Text(text, style = MaterialTheme.typography.titleSmall)
    }
}

/**
 * Le malaise d'une personne (#18749) : son état, et — dans sa fiche et son profil, pour un Sang — « Prévenir {nom} si je
 * ne me sens pas bien ». Coché par défaut une fois l'accord GLOBAL donné (c'est le GET qui le dit) ; désactivé, avec la
 * phrase qui le dit, tant qu'il ne l'est pas. Optimiste avec retour arrière sur un refus.
 */
@Composable
fun UnwellPersonSection(userId: String, name: String, surface: UnwellPersonSurface, modifier: Modifier = Modifier) {
    val state = rememberUnwell(userId)
    val gateway = LocalUnwellSettings.current
    val offersSharing = gateway != null && surface != UnwellPersonSurface.CONVERSATION_INFO
    if (state == null && !offersSharing) return
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        state?.let { UnwellSinceLine(it, name) }
        if (offersSharing && gateway != null) SharePart(userId = userId, name = name, gateway = gateway)
    }
}

@Composable
private fun SharePart(userId: String, name: String, gateway: UnwellSettingsGateway) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val failed = stringResource(R.string.unwell_failed)
    val busy = stringResource(R.string.unwell_busy)
    var settings by remember(userId) { mutableStateOf<UnwellPersonSettings?>(null) }
    val consent by gateway.consent.collectAsStateWithLifecycle()
    LaunchedEffect(gateway, userId) {
        settings = gateway.personSettings(userId)
        if (gateway.consent.value == null) gateway.loadConsent()
    }
    val loaded = settings ?: return
    if (!UnwellPersonRules.mayShare(loaded.level)) return
    val consented = consent?.isCurrent == true
    BatterySwitchRow(
        title = stringResource(R.string.unwell_share_person, name),
        hint = if (consented) stringResource(R.string.unwell_share_person_scope) else stringResource(R.string.unwell_share_person_needs_consent),
        checked = UnwellPersonRules.checked(loaded.shared, consented),
        enabled = consented,
        onChange = { shared ->
            val before = loaded
            settings = loaded.copy(shared = shared)
            scope.launch {
                val outcome = gateway.setShared(userId, shared)
                if (!outcome.keepsSwitch) settings = before
                when (outcome) {
                    UnwellShareOutcome.BUSY -> Toast.makeText(context, busy, Toast.LENGTH_SHORT).show()
                    UnwellShareOutcome.FAILED -> Toast.makeText(context, failed, Toast.LENGTH_SHORT).show()
                    UnwellShareOutcome.SAVED -> Unit
                }
            }
        },
    )
}
