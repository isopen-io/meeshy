package me.meeshy.ui.component.motion

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.time.ZoneId
import kotlinx.coroutines.delay
import me.meeshy.sdk.model.motion.MotionMode
import me.meeshy.sdk.model.motion.MotionPersonRules
import me.meeshy.sdk.model.motion.MotionPresentation
import me.meeshy.sdk.model.motion.MotionSince
import me.meeshy.sdk.model.motion.MotionState
import me.meeshy.sdk.motion.MotionStore
import me.meeshy.ui.R
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/** Le magasin du mode de déplacement de la session (#18742), fourni à la racine (`MainActivity`). Absent : rien n'est montré. */
val LocalMotionStore = staticCompositionLocalOf<MotionStore?> { null }

/**
 * Le mode de [userId], lu AU PLUS BAS niveau (seule la surface qui l'appelle se recompose). `null` sans état servi,
 * TOUJOURS pour moi-même, et dès que son expiration passe — même écran ouvert, même sans `motion:cleared`. Cache d'abord.
 */
@Composable
fun rememberMotion(userId: String?): MotionState? {
    val store = LocalMotionStore.current ?: return null
    if (!MotionPersonRules.shows(userId, store.viewerId)) return null
    val flow = remember(store, userId) { store.stateOf(userId) }
    val initial = remember(store, userId) { userId?.let(store.roster.value.byUser::get) }
    val served by flow.collectAsStateWithLifecycle(initialValue = initial)
    val live by produceState(initialValue = served?.takeIf { it.isLiveAt(System.currentTimeMillis()) }, served) {
        value = served?.takeIf { it.isLiveAt(System.currentTimeMillis()) }
        val remaining = MotionPresentation.visibleFor(served, System.currentTimeMillis()) ?: return@produceState
        delay(remaining)
        value = null
    }
    return live
}

/** L'icône d'un mode : à pied, vélo, voiture, transport, immobile. */
fun MotionMode.glyph(): ImageVector = when (this) {
    MotionMode.WALKING -> MeeshyIcons.Walking
    MotionMode.CYCLING -> MeeshyIcons.Cycling
    MotionMode.AUTOMOTIVE -> MeeshyIcons.CarFilled
    MotionMode.TRANSIT -> MeeshyIcons.TransitFilled
    MotionMode.STATIONARY -> MeeshyIcons.PersonFilled
}

/** « À pied depuis 10 min », « En voiture depuis 1 h 20 min », « Immobile depuis 14:05 » — recalculé chaque minute. */
@Composable
fun motionSinceText(state: MotionState): String {
    val nowMs by rememberMinuteClock()
    val locale = LocalConfiguration.current.locales[0]
    val since = remember(state.mode, state.sinceMillis, nowMs, locale) {
        MotionPresentation.since(state.mode, state.sinceMillis, nowMs, ZoneId.systemDefault(), locale)
    }
    val duration = when (since) {
        is MotionSince.Minutes -> stringResource(R.string.motion_duration_minutes, since.minutes)
        is MotionSince.Hours -> stringResource(R.string.motion_duration_hours, since.hours, since.minutes)
        is MotionSince.Clock -> return stringResource(R.string.motion_stationary_since_clock, since.text)
    }
    return stringResource(state.mode.forRes(), duration)
}

private fun MotionMode.forRes(): Int = when (this) {
    MotionMode.WALKING -> R.string.motion_walking_for
    MotionMode.CYCLING -> R.string.motion_cycling_for
    MotionMode.AUTOMOTIVE -> R.string.motion_automotive_for
    MotionMode.TRANSIT -> R.string.motion_transit_for
    MotionMode.STATIONARY -> R.string.motion_stationary_for
}

@Composable
private fun rememberMinuteClock(): State<Long> = produceState(initialValue = System.currentTimeMillis()) {
    while (true) {
        delay(CLOCK_TICK_MS)
        value = System.currentTimeMillis()
    }
}

private const val CLOCK_TICK_MS: Long = 60_000L

/** L'en-tête déplié d'un direct : « En voiture depuis 12 min », discret ; rien sans état. TalkBack dit qui. */
@Composable
fun MotionHeadline(userId: String?, name: String, modifier: Modifier = Modifier) {
    val state = rememberMotion(userId) ?: return
    val text = motionSinceText(state)
    val spoken = stringResource(R.string.motion_a11y, name, text)
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(imageVector = state.mode.glyph(), contentDescription = null, tint = MeeshyTheme.tokens.textSecondary, modifier = Modifier.size(12.dp))
        Text(
            text = text,
            style = MaterialTheme.typography.labelSmall,
            color = MeeshyTheme.tokens.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** La ligne de la fiche et du profil : l'icône du mode et « À pied depuis 10 min ». */
@Composable
fun MotionSinceLine(state: MotionState, name: String, modifier: Modifier = Modifier) {
    val text = motionSinceText(state)
    val spoken = stringResource(R.string.motion_a11y, name, text)
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(imageVector = state.mode.glyph(), contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
        Text(text, style = MaterialTheme.typography.titleSmall)
    }
}
