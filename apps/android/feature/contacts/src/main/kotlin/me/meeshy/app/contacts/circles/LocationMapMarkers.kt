package me.meeshy.app.contacts.circles

import me.meeshy.sdk.model.location.GeoPoint

/** Ce qu'un point de la scène porte : la nappe de densité (ancrée au centre), mon épingle, ou les zones et publications. */
internal enum class LocationMapMarker { DENSITY, OWN, OTHERS }

/**
 * LES POINTS DE LA SCÈNE DE LA CARTE UNIFIÉE (#21929), dans l'ordre de pose : la nappe au centre, les zones, les publications,
 * moi, puis les personnes au-dessus. Un point n'y paraît qu'une fois : quand « ma position » fait voler la carte sur moi, mon
 * point devient le centre, et il porte alors la nappe ET mon épingle au lieu de céder l'une à l'autre.
 */
internal object LocationMapMarkers {
    fun points(
        center: GeoPoint,
        showsDensity: Boolean,
        zones: List<GeoPoint>,
        publications: List<GeoPoint>,
        own: GeoPoint?,
        people: List<GeoPoint>,
    ): List<GeoPoint> = buildList {
        if (showsDensity) add(center)
        addAll(zones)
        addAll(publications)
        own?.let(::add)
        addAll(people)
    }.distinct()

    fun carries(point: GeoPoint, center: GeoPoint, showsDensity: Boolean, own: GeoPoint?): List<LocationMapMarker> {
        val density = showsDensity && point == center
        return when {
            point == own && density -> listOf(LocationMapMarker.DENSITY, LocationMapMarker.OWN)
            point == own -> listOf(LocationMapMarker.OWN)
            density -> listOf(LocationMapMarker.DENSITY)
            else -> listOf(LocationMapMarker.OTHERS)
        }
    }
}
