package me.meeshy.app.contacts.circles

import me.meeshy.sdk.model.location.GeoPoint

/**
 * Ce qu'un point de la scène porte : la nappe de densité et le trait vers la personne choisie (tous deux ancrés au centre),
 * mon épingle, ou les zones et publications.
 */
internal enum class LocationMapMarker { DENSITY, TRACE, OWN, OTHERS }

/**
 * LES POINTS DE LA SCÈNE DE LA CARTE UNIFIÉE (#21929), dans l'ordre de pose : la nappe au centre, les zones, les publications,
 * moi, puis les personnes au-dessus. Un point n'y paraît qu'une fois : quand « ma position » fait voler la carte sur moi, mon
 * point devient le centre, et il porte alors la nappe ET mon épingle au lieu de céder l'une à l'autre.
 */
internal object LocationMapMarkers {
    @Suppress("LongParameterList")
    fun points(
        center: GeoPoint,
        showsDensity: Boolean,
        zones: List<GeoPoint>,
        publications: List<GeoPoint>,
        own: GeoPoint?,
        people: List<GeoPoint>,
        showsTrace: Boolean = false,
    ): List<GeoPoint> = buildList {
        if (showsDensity || showsTrace) add(center)
        addAll(zones)
        addAll(publications)
        own?.let(::add)
        addAll(people)
    }.distinct()

    /** Au centre, la nappe puis le trait (#22681), sous mon épingle quand j'y suis ; ailleurs, mon épingle ou le reste. */
    fun carries(point: GeoPoint, center: GeoPoint, showsDensity: Boolean, own: GeoPoint?, showsTrace: Boolean = false): List<LocationMapMarker> {
        val atCenter = point == center
        val layers = listOfNotNull(
            LocationMapMarker.DENSITY.takeIf { showsDensity && atCenter },
            LocationMapMarker.TRACE.takeIf { showsTrace && atCenter },
            LocationMapMarker.OWN.takeIf { point == own },
        )
        return layers.ifEmpty { listOf(LocationMapMarker.OTHERS) }
    }
}
