package me.meeshy.app.contacts.circles

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import kotlin.math.abs
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.location.SlippyMap
import me.meeshy.sdk.model.relation.LocationMapGrouping
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationsFan

/** Au-delà de ce débord, une épingle hors de l'écran ne compte pas dans le seuil du regroupement (iso iOS : + 60 pt). */
private const val VISIBLE_MARGIN_DP = 60.0

/** Les épingles de personnes posées sur la scène : les seules à leur point (éventail compris) et les groupes comptés. */
internal data class LocationMapPeopleStage(
    val singles: Map<GeoPoint, SharedLocationPin>,
    val groups: Map<GeoPoint, LocationMapGrouping.PlacedGroup>,
) {
    val points: List<GeoPoint> get() = singles.keys.toList() + groups.keys
}

/**
 * LES PERSONNES DE LA SCÈNE (#22682), iso `LocationMapPinsLayer` (iOS) : au-delà de 30 épingles VISIBLES, les voisines se
 * regroupent ([LocationMapGrouping]) — jamais [keepApart] (la personne choisie, celle qui voyage) ; les autres s'écartent en
 * éventail quand elles partagent un point.
 */
@Composable
@Suppress("LongParameterList")
internal fun rememberPeopleStage(
    pins: List<SharedLocationPin>,
    center: GeoPoint,
    zoom: Int,
    widthDp: Int,
    heightDp: Int,
    keepApart: Set<String>,
    fanDistanceDp: Double,
): LocationMapPeopleStage {
    val visible = remember(pins, center, zoom, widthDp, heightDp) { visibleIds(pins, center, zoom, widthDp, heightDp) }
    val grouping = remember(pins, visible, zoom, keepApart) {
        LocationMapGrouping.place(
            pins.filter { it.userId in visible }.map { it.userId to it.point },
            keepApart,
            zoom,
            SlippyMap.TILE_SIZE,
        )
    }
    return remember(pins, grouping, zoom) {
        val grouped = grouping.groups.flatMap { it.ids }.toSet()
        val singles = pins.filterNot { it.userId in grouped }
        val fanned = SharedLocationsFan.place(singles.map { it.userId to it.point }, zoom, SlippyMap.TILE_SIZE, fanDistanceDp)
        LocationMapPeopleStage(
            singles = singles.associateBy { fanned[it.userId] ?: it.point },
            groups = grouping.groups.associateBy { it.center },
        )
    }
}

private fun visibleIds(pins: List<SharedLocationPin>, center: GeoPoint, zoom: Int, widthDp: Int, heightDp: Int): Set<String> {
    val (cx, cy) = SlippyMap.worldPixel(center, zoom)
    val halfWidth = widthDp / 2.0 + VISIBLE_MARGIN_DP
    val halfHeight = heightDp / 2.0 + VISIBLE_MARGIN_DP
    return pins.filter { pin ->
        val (x, y) = SlippyMap.worldPixel(pin.point, zoom)
        abs(x - cx) <= halfWidth && abs(y - cy) <= halfHeight
    }.map { it.userId }.toSet()
}
