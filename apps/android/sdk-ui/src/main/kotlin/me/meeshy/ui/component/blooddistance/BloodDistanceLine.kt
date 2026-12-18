package me.meeshy.ui.component.blooddistance

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import me.meeshy.sdk.blooddistance.BloodDistanceStore
import me.meeshy.sdk.model.blooddistance.BloodDistancePresentation
import me.meeshy.sdk.model.blooddistance.BloodDistanceState
import me.meeshy.sdk.model.blooddistance.BloodDistanceText
import me.meeshy.ui.R
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/** Le magasin des distances de la session (#18752), fourni à la racine (`MainActivity`). Absent : rien n'est montré. */
val LocalBloodDistanceStore = staticCompositionLocalOf<BloodDistanceStore?> { null }

/**
 * La distance à [userId], lue AU PLUS BAS niveau (seule la surface qui l'appelle se recompose). `null` sans état servi,
 * TOUJOURS pour moi-même, et dès que son expiration passe — même écran ouvert, même sans `blood-distance:cleared`. Cache
 * d'abord : la dernière liste rangée se peint avant tout réseau.
 */
@Composable
fun rememberBloodDistance(userId: String?): BloodDistanceState? {
    val store = LocalBloodDistanceStore.current ?: return null
    if (!BloodDistancePresentation.shows(userId, store.viewerId)) return null
    val flow = remember(store, userId) { store.stateOf(userId) }
    val initial = remember(store, userId) { userId?.let(store.roster.value.byUser::get) }
    val served by flow.collectAsStateWithLifecycle(initialValue = initial)
    val live by produceState(initialValue = served?.takeIf { it.isLiveAt(System.currentTimeMillis()) }, served) {
        value = served?.takeIf { it.isLiveAt(System.currentTimeMillis()) }
        val remaining = BloodDistancePresentation.visibleFor(served, System.currentTimeMillis()) ?: return@produceState
        delay(remaining)
        value = null
    }
    return live
}

/**
 * Ce que l'écran affiche et ce que TalkBack lit : « à 3,2 km » / « Awa est à 3,2 kilomètres ». [figure] est la distance
 * nue (« 3,2 km », ou « tout près »), pour une surface qui la pose derrière l'épingle (#24050).
 */
data class BloodDistanceWords(val shown: String, val spoken: String, val figure: String = shown)

/** Les mots d'une distance servie, pour une surface qui la pose elle-même (la ligne d'ami de la vue Amis v2). */
@Composable
fun bloodDistanceWords(state: BloodDistanceState, name: String): BloodDistanceWords {
    val locale = LocalConfiguration.current.locales[0]
    val text = remember(state.distance, locale) { BloodDistancePresentation.of(state.distance, locale) }
    return when (text) {
        BloodDistanceText.Near -> BloodDistanceWords(
            shown = stringResource(R.string.blood_distance_near),
            spoken = stringResource(R.string.blood_distance_spoken_near, name),
        )
        is BloodDistanceText.Meters -> BloodDistanceWords(
            shown = stringResource(R.string.blood_distance_at, stringResource(R.string.blood_distance_m, text.number)),
            figure = stringResource(R.string.blood_distance_m, text.number),
            spoken = stringResource(
                R.string.blood_distance_spoken,
                name,
                pluralStringResource(R.plurals.blood_distance_m_long, text.pluralCount, text.number),
            ),
        )
        is BloodDistanceText.Kilometers -> BloodDistanceWords(
            shown = stringResource(R.string.blood_distance_at, stringResource(R.string.blood_distance_km, text.number)),
            figure = stringResource(R.string.blood_distance_km, text.number),
            spoken = stringResource(
                R.string.blood_distance_spoken,
                name,
                pluralStringResource(R.plurals.blood_distance_km_long, text.pluralCount, text.number),
            ),
        )
    }
}

/** L'en-tête déplié d'un direct : « à 3,2 km », discret, à côté de l'heure locale et du mode ; rien sans état. */
@Composable
fun BloodDistanceHeadline(userId: String?, name: String, modifier: Modifier = Modifier) {
    val state = rememberBloodDistance(userId) ?: return
    val words = bloodDistanceWords(state, name)
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = words.spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(imageVector = MeeshyIcons.LocationFilled, contentDescription = null, tint = MeeshyTheme.tokens.textSecondary, modifier = Modifier.size(12.dp))
        Text(
            text = words.shown,
            style = MaterialTheme.typography.labelSmall,
            color = MeeshyTheme.tokens.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** La ligne de la fiche, des infos d'un direct et du profil : l'épingle et « à 3,2 km » ; rien sans état ou expiré. */
@Composable
fun BloodDistancePersonLine(userId: String?, name: String, modifier: Modifier = Modifier) {
    val state = rememberBloodDistance(userId) ?: return
    val words = bloodDistanceWords(state, name)
    Row(
        modifier.semantics(mergeDescendants = true) { contentDescription = words.spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(imageVector = MeeshyIcons.LocationFilled, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
        Text(words.shown, style = MaterialTheme.typography.titleSmall)
    }
}
