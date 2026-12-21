package me.meeshy.app.contacts.circles

import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationsMap

/** Le poids d'un cadrage : un cadrage plus lourd remplace un plus léger, jamais l'inverse. */
internal enum class LocationMapFrameRank { REGION, MINE, PEOPLE }

/** Où la caméra se pose, et ce qui l'y a posée. */
internal data class LocationMapFrame(val center: GeoPoint, val zoom: Int, val rank: LocationMapFrameRank)

/**
 * LE CADRAGE D'OUVERTURE DE LA CARTE UNIFIÉE (#21929), iso `UnifiedMapCamera` (iOS). La carte ne reste JAMAIS en (0, 0) :
 * les personnes localisées, cadrées avec moi ; sinon moi, à l'échelle d'une ville ; sinon ma dernière position connue,
 * même ancienne ; sinon la région de l'appareil ; sinon le monde. Un cadrage provisoire cède à un meilleur quand ses
 * données arrivent (les épingles après le cache), jamais après un geste de l'utilisateur.
 */
internal object LocationMapOpening {
    /** Autour de moi : environ 1,5 km de rayon sur un téléphone, comme `UnifiedMapCamera.aroundRadiusMeters`. */
    const val AROUND_ME_ZOOM: Int = 13
    const val LAST_KNOWN_ZOOM: Int = 10
    const val COUNTRY_ZOOM: Int = 5
    const val WIDE_COUNTRY_ZOOM: Int = 3
    const val WORLD_ZOOM: Int = 2
    val WORLD_CENTER: GeoPoint = GeoPoint(30.0, 10.0)

    @Suppress("LongParameterList")
    fun frame(
        framed: List<GeoPoint>,
        own: GeoPoint?,
        lastKnown: GeoPoint?,
        country: String?,
        widthDp: Int,
        heightDp: Int,
        tileSize: Int,
    ): LocationMapFrame {
        if (framed.isNotEmpty()) {
            val fit = SharedLocationsMap.fit((framed + listOfNotNull(own)).distinct(), widthDp, heightDp, tileSize)
            if (fit != null) return LocationMapFrame(fit.first, fit.second, LocationMapFrameRank.PEOPLE)
        }
        if (own != null) return LocationMapFrame(own, AROUND_ME_ZOOM, LocationMapFrameRank.MINE)
        if (lastKnown != null) return LocationMapFrame(lastKnown, LAST_KNOWN_ZOOM, LocationMapFrameRank.REGION)
        return region(country)
    }

    /** Un cadrage remplace le courant s'il est plus lourd, et tant que l'utilisateur n'a pas pris la carte en main. */
    fun replaces(current: LocationMapFrameRank?, next: LocationMapFrame, userMoved: Boolean): Boolean =
        !userMoved && (current == null || next.rank > current)

    /** Le vol vers une personne choisie au rail : la carte vient sur elle, au moins à l'échelle d'une épingle seule. */
    fun flight(to: GeoPoint, zoom: Int): Pair<GeoPoint, Int> = to to maxOf(zoom, SharedLocationsMap.SINGLE_PIN_ZOOM)

    /** La région de l'appareil (le pays de sa locale), sinon le monde. */
    fun region(country: String?): LocationMapFrame {
        val known = country?.uppercase()?.let(COUNTRIES::get)
            ?: return LocationMapFrame(WORLD_CENTER, WORLD_ZOOM, LocationMapFrameRank.REGION)
        return LocationMapFrame(known.first, known.second, LocationMapFrameRank.REGION)
    }

    private fun country(lat: Double, lng: Double, zoom: Int = COUNTRY_ZOOM) = GeoPoint(lat, lng) to zoom

    private val COUNTRIES: Map<String, Pair<GeoPoint, Int>> = mapOf(
        "FR" to country(46.6, 2.4),
        "BE" to country(50.6, 4.6, 7),
        "CH" to country(46.8, 8.2, 7),
        "LU" to country(49.8, 6.1, 8),
        "MC" to country(43.7, 7.4, 11),
        "DE" to country(51.2, 10.4),
        "ES" to country(40.2, -3.6),
        "IT" to country(42.8, 12.6),
        "PT" to country(39.6, -8.0, 6),
        "GB" to country(54.0, -2.5),
        "IE" to country(53.2, -8.1, 6),
        "NL" to country(52.2, 5.3, 7),
        "PL" to country(52.0, 19.4),
        "RO" to country(45.9, 25.0),
        "TR" to country(39.0, 35.2),
        "RU" to country(56.0, 60.0, WIDE_COUNTRY_ZOOM),
        "UA" to country(49.0, 31.4),
        "GR" to country(39.0, 22.0, 6),
        "MA" to country(31.8, -6.8),
        "DZ" to country(32.0, 3.0, 4),
        "TN" to country(34.0, 9.5, 6),
        "EG" to country(26.8, 30.8),
        "SN" to country(14.4, -14.5, 6),
        "CI" to country(7.6, -5.5, 6),
        "CM" to country(5.7, 12.4),
        "CD" to country(-2.9, 23.6, 4),
        "CG" to country(-0.7, 15.2, 6),
        "GA" to country(-0.6, 11.6, 6),
        "ML" to country(17.5, -3.9),
        "BF" to country(12.3, -1.6, 6),
        "NE" to country(17.6, 8.1),
        "TG" to country(8.6, 0.9, 6),
        "BJ" to country(9.3, 2.3, 6),
        "GN" to country(10.4, -10.9, 6),
        "MG" to country(-19.4, 46.7),
        "NG" to country(9.1, 8.7),
        "GH" to country(7.9, -1.0, 6),
        "KE" to country(0.2, 37.9),
        "ZA" to country(-29.0, 25.1),
        "US" to country(39.8, -98.6, WIDE_COUNTRY_ZOOM),
        "CA" to country(56.1, -96.0, WIDE_COUNTRY_ZOOM),
        "MX" to country(23.6, -102.5, 4),
        "BR" to country(-10.8, -52.9, WIDE_COUNTRY_ZOOM),
        "AR" to country(-35.4, -65.2, WIDE_COUNTRY_ZOOM),
        "HT" to country(19.0, -72.4, 7),
        "CN" to country(35.0, 104.2, WIDE_COUNTRY_ZOOM),
        "JP" to country(36.6, 138.3),
        "IN" to country(22.0, 79.0, 4),
        "AU" to country(-25.3, 133.8, WIDE_COUNTRY_ZOOM),
    )
}
