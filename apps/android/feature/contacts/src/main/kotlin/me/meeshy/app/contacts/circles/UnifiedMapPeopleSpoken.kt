package me.meeshy.app.contacts.circles

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationFix
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.ui.component.circles.levelTitle

/** Ce qu'il faut, hors de l'épingle, pour dire une personne : sa fraîcheur servie, ma position, l'heure. */
internal data class PeopleSpokenInputs(
    val updatedAt: Map<String, Long> = emptyMap(),
    val own: GeoPoint? = null,
    val nowMillis: Long = 0L,
)

/**
 * CE QU'UNE PERSONNE DIT D'ELLE AU RAIL (#22683), iso `UnifiedMapPeopleCopy.spoken` (iOS, #22642) : « Léo Marchetti, Proche,
 * À pied · Au quartier près · il y a 2 min, environ 1 km de moi ». La fiche ne montre plus que l'âge et la distance nue
 * (#24046) : le cercle, la précision servie et « de moi » vivent ici, pour la voix. La batterie et l'écoute, qu'Android ne
 * sert pas encore à la fiche (#22569), ne se disent pas.
 */
@Composable
internal fun personSpoken(pin: SharedLocationPin, inputs: PeopleSpokenInputs): String {
    val updatedAt = inputs.updatedAt[pin.userId]
    val fix = inputs.own?.let { SharedLocationFix.of(it.latitude, it.longitude) }
    val plan = PersonLocationSheetPlan.of(pin, updatedAt, fix, inputs.nowMillis)
    val distance = when (val said = PersonCardLayout.distance(plan.distanceMeters, pin.precision, canAuthorize = false)) {
        is PersonCardDistance.Known -> personDistanceSaid(said)
        else -> null
    }
    return listOfNotNull(personSaid(pin, updatedAt, inputs.nowMillis), distance).joinToString(", ")
}

/** Qui, son cercle, où et depuis quand : ce que l'en-tête de la fiche dit à la voix, et le début de la phrase du rail. */
@Composable
internal fun personSaid(pin: SharedLocationPin, updatedAtMillis: Long?, nowMillis: Long): String = listOfNotNull(
    pin.name ?: stringResource(R.string.circles_locations_someone),
    pin.circle?.let { levelTitle(it.level, null) },
    whereAndWhen(pin, updatedAtMillis, nowMillis),
).joinToString(", ")

/** « 2,4 km de moi », « Environ 3 km de moi » : la distance telle que la voix la dit, à la maille de la position servie. */
@Composable
internal fun personDistanceSaid(distance: PersonCardDistance.Known): String = stringResource(
    if (distance.isApproximate) R.string.location_map_distance_about else R.string.location_map_distance_from_me,
    formatShortDistance(distance.meters, distance.isApproximate),
)
