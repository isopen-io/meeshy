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
 * À pied · Quartier · il y a 2 min, environ 1 km de moi ». Seulement ce que la fiche montre, dans son ordre ; la batterie et
 * l'écoute, qu'Android ne sert pas encore à la fiche (#22569), ne se disent pas.
 */
@Composable
internal fun personSpoken(pin: SharedLocationPin, inputs: PeopleSpokenInputs): String {
    val updatedAt = inputs.updatedAt[pin.userId]
    val fix = inputs.own?.let { SharedLocationFix.of(it.latitude, it.longitude) }
    val plan = PersonLocationSheetPlan.of(pin, updatedAt, fix, inputs.nowMillis)
    val distance = when (val said = PersonCardLayout.distance(plan.distanceMeters, pin.precision, canAuthorize = false)) {
        is PersonCardDistance.Known -> stringResource(
            if (said.isApproximate) R.string.location_map_distance_about else R.string.location_map_distance_from_me,
            formatDistance(said.meters),
        )
        else -> null
    }
    return listOfNotNull(
        pin.name ?: stringResource(R.string.circles_locations_someone),
        pin.circle?.let { levelTitle(it.level, null) },
        whereAndWhen(pin, plan.freshness, inputs.nowMillis),
        distance,
    ).joinToString(", ")
}
