package me.meeshy.app.contacts.circles

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import java.util.Locale
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.relation.SharedLocationWindow

/** « 42 min restantes », « 3 h 05 restantes » : le temps de partage qu'il reste. */
@Composable
internal fun remainingText(window: SharedLocationWindow): String {
    val minutes = window.remainingMinutes
    return if (minutes < 60) {
        stringResource(R.string.location_map_remaining_minutes, minutes)
    } else {
        stringResource(R.string.location_map_remaining_hours, minutes / 60, minutes % 60)
    }
}

/** Une distance qui se lit d'un coup d'œil : « 850 m », « 2,4 km » selon la langue. */
internal fun formatDistance(meters: Double, locale: Locale = Locale.getDefault()): String =
    if (meters < 1_000) String.format(locale, "%d m", meters.toInt()) else String.format(locale, "%.1f km", meters / 1_000)
