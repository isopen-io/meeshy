package me.meeshy.ui.component.localtime

import android.text.format.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.localtime.LocalTimeSettingsGateway
import me.meeshy.sdk.localtime.LocalTimeStore
import me.meeshy.sdk.model.localtime.LocalTimePresentation
import me.meeshy.sdk.model.localtime.LocalTimeRules
import me.meeshy.ui.R
import me.meeshy.ui.component.battery.BatterySwitchRow
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Le magasin de l'heure locale de la session (#18739), fourni à la racine de l'app (`MainActivity`). Absent (aperçus,
 * tests) : rien n'est montré — rien n'est fabriqué.
 */
val LocalLocalTimeStore = staticCompositionLocalOf<LocalTimeStore?> { null }

/** Le réglage « Partager mon heure locale avec mes Amis », fourni à la racine ; absent, l'interrupteur ne s'affiche pas. */
val LocalLocalTimeSettings = staticCompositionLocalOf<LocalTimeSettingsGateway?> { null }

/** Ce qui s'affiche : son fuseau, et l'instant (à la minute) auquel on le lit. */
data class LocalTimeShown(val timeZone: String, val nowMs: Long)

/**
 * L'heure locale de [userId], lue AU PLUS BAS niveau (seule la surface qui l'appelle se recompose) : `null` pour moi,
 * sans fuseau servi, ou quand son décalage ne diffère pas du mien À L'INSTANT ([LocalTimePresentation.shownTimeZone]).
 * Cache d'abord. L'horloge avance à la minute pleine, et MON fuseau se relit à chaque minute (je voyage aussi).
 */
@Composable
fun rememberShownLocalTime(userId: String?): LocalTimeShown? {
    val store = LocalLocalTimeStore.current ?: return null
    if (!LocalTimeRules.shows(userId, store.viewerId)) return null
    val flow = remember(store, userId) { store.timeZoneOf(userId) }
    val initial = remember(store, userId) { store.roster.value.timeZoneOf(userId) }
    val theirs by flow.collectAsStateWithLifecycle(initialValue = initial)
    val zone = theirs ?: return null
    val nowMs by produceState(initialValue = System.currentTimeMillis()) {
        while (true) {
            delay(LocalTimePresentation.millisToNextMinute(System.currentTimeMillis()))
            value = System.currentTimeMillis()
        }
    }
    val mine = remember(nowMs) { runCatching { ZoneId.systemDefault().id }.getOrNull() }
    val shown = LocalTimePresentation.shownTimeZone(mine = mine, theirs = zone, nowMs = nowMs) ?: return null
    return LocalTimeShown(shown, nowMs)
}

/** L'heure courte dans la langue de l'interface, au format 12 h / 24 h du réglage système. */
@Composable
private fun clockOf(shown: LocalTimeShown): String? {
    val context = LocalContext.current
    val locale: Locale = LocalConfiguration.current.locales[0]
    val pattern = remember(locale) {
        runCatching { DateFormat.getBestDateTimePattern(locale, if (DateFormat.is24HourFormat(context)) "Hm" else "hm") }.getOrNull()
    }
    return remember(shown, locale, pattern) { LocalTimePresentation.clockText(shown.timeZone, shown.nowMs, locale, pattern) }
}

/** L'en-tête d'un direct : « Il est 3:10 chez Awa », discret ; rien quand nos heures sont les mêmes. */
@Composable
fun LocalTimeHeadline(userId: String?, name: String, modifier: Modifier = Modifier) {
    val shown = rememberShownLocalTime(userId) ?: return
    val clock = clockOf(shown) ?: return
    Text(
        text = stringResource(R.string.local_time_headline, clock, name),
        style = MaterialTheme.typography.labelSmall,
        color = MeeshyTheme.tokens.textSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier,
    )
}

/** La fiche et le profil : « Heure locale · 3:10 (UTC+9) » ; rien sans fuseau servi ou quand nos heures sont les mêmes. */
@Composable
fun LocalTimePersonLine(userId: String, modifier: Modifier = Modifier) {
    val shown = rememberShownLocalTime(userId) ?: return
    val clock = clockOf(shown) ?: return
    val offset = LocalTimePresentation.offsetLabelAt(shown.timeZone, shown.nowMs) ?: return
    val title = stringResource(R.string.local_time_line_title)
    val value = stringResource(R.string.local_time_line_value, clock, LocalTimePresentation.ltrIsolated(offset))
    Row(
        modifier.semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(imageVector = MeeshyIcons.Schedule, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
        Text("$title · $value", style = MaterialTheme.typography.titleSmall)
    }
}

/** « Partager mon heure locale avec mes Amis » : la coupure globale, côté émetteur, dans MON profil. Optimiste. */
@Composable
fun LocalTimeSharingSwitch(modifier: Modifier = Modifier) {
    val gateway = LocalLocalTimeSettings.current ?: return
    val scope = rememberCoroutineScope()
    val enabled by gateway.sharingEnabled.collectAsStateWithLifecycle()
    LaunchedEffect(gateway) { gateway.loadSharing() }
    val known = enabled ?: return
    BatterySwitchRow(
        title = stringResource(R.string.local_time_share_global_title),
        hint = stringResource(R.string.local_time_share_global_scope),
        checked = known,
        enabled = true,
        onChange = { next -> scope.launch { gateway.setSharing(next) } },
        modifier = modifier,
    )
}
