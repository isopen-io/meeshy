package me.meeshy.app.contacts.circles

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import java.util.Locale
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.relation.SharedLocationWindow
import me.meeshy.sdk.model.relation.UnifiedMapDistance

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

/**
 * La distance NUE d'une fiche, d'un trait ou d'une rangée (#24046) : « 850 m », « 2,4 km ». Une distance arrondie à la
 * maille d'un partage flou se dit sans décimale (« 3 km ») : le chiffre ne promet pas plus que la position servie.
 */
internal fun formatShortDistance(meters: Double, isApproximate: Boolean, locale: Locale = Locale.getDefault()): String =
    if (isApproximate && meters >= 1_000) String.format(locale, "%d km", Math.round(meters / 1_000)) else formatDistance(meters, locale)

/** La même, depuis la distance telle que la loi la rend ; une distance inconnue ne se dit pas. */
internal fun formatShortDistance(distance: UnifiedMapDistance, locale: Locale = Locale.getDefault()): String? = when (distance) {
    is UnifiedMapDistance.Exact -> formatShortDistance(distance.meters, isApproximate = false, locale = locale)
    is UnifiedMapDistance.Approximate -> formatShortDistance(distance.meters, isApproximate = true, locale = locale)
    UnifiedMapDistance.Unknown -> null
}
