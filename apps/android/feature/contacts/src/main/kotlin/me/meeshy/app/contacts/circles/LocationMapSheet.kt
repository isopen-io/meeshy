package me.meeshy.app.contacts.circles

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import java.util.Locale
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.relation.SharedLocationShownArrival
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

/** Une durée brève : « 12 min », « 1 h 05 » (iso `LocationMapCopy.minutesShort`, #24806). */
@Composable
internal fun minutesShortText(minutes: Int): String =
    if (minutes < 60) {
        stringResource(R.string.location_map_remaining_short_minutes, minutes)
    } else {
        stringResource(R.string.location_map_remaining_short_hours, minutes / 60, minutes % 60)
    }

/**
 * Dans combien de temps un proche arrive (#24710, iso `LocationMapCopy.arrival`) : « Arrive dans 12 min · 2,4 km » ;
 * l'heure passée se dit « Arrive · 30 m », jamais un temps négatif.
 */
@Composable
internal fun arrivalText(arrival: SharedLocationShownArrival): String {
    val span = formatDistance(arrival.meters.toDouble())
    if (arrival.minutes <= 0) return stringResource(R.string.location_map_arrival_now, span)
    return stringResource(R.string.location_map_arrival_in, minutesShortText(arrival.minutes), span)
}

/** La pastille courte de la fiche : « 12 min », ou « Arrive ». */
@Composable
internal fun arrivalShortText(arrival: SharedLocationShownArrival): String =
    if (arrival.minutes <= 0) stringResource(R.string.location_map_arrival_now_short) else minutesShortText(arrival.minutes)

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
