package me.meeshy.sdk.model.relation

import kotlin.math.roundToLong
import me.meeshy.sdk.model.location.GeoPoint

/** Le grain d'un titre de lieu, du plus large au plus fin (iso `UnifiedMapPlaceLevel`, iOS). */
public enum class UnifiedMapPlaceLevel { COUNTRY, REGION, CITY, DISTRICT, LANDMARK }

/** Ce qu'un géocodage inverse sait du centre de la carte, grain par grain. Un nom vide compte pour absent. */
public data class UnifiedMapPlaceParts(
    val country: String? = null,
    val region: String? = null,
    val city: String? = null,
    val district: String? = null,
    val landmark: String? = null,
    /** Une mer ou un lac : ce qui reste quand le centre n'est dans aucun pays. */
    val water: String? = null,
) {
    public fun name(level: UnifiedMapPlaceLevel): String? = said(
        when (level) {
            UnifiedMapPlaceLevel.COUNTRY -> country
            UnifiedMapPlaceLevel.REGION -> region
            UnifiedMapPlaceLevel.CITY -> city
            UnifiedMapPlaceLevel.DISTRICT -> district
            UnifiedMapPlaceLevel.LANDMARK -> landmark
        },
    )

    public companion object {
        public fun said(raw: String?): String? = raw?.trim()?.takeIf { it.isNotEmpty() }
    }
}

/**
 * LE TITRE DE LIEU DE LA CARTE (#24074), iso `UnifiedMapPlaceTitle` (iOS) : ce que la carte montre, dit en un nom, au grain
 * de son zoom — pays, région, ville, quartier, lieu d'intérêt.
 *
 * - Le grain se lit au RAYON du cadre ([MapPublicationRules.radiusKm], la moitié de la plus grande étendue visible) : il ne
 *   dépend ni de l'écran ni de la latitude.
 * - Un grain que le géocodage ne nomme pas cède au grain plus LARGE le plus proche (quartier absent : la ville) ; sans rien
 *   de plus large, au grain plus fin le plus proche ; en mer, à l'étendue d'eau.
 */
public data class UnifiedMapPlaceTitle(val level: UnifiedMapPlaceLevel, val text: String) {
    public companion object {
        public const val COUNTRY_FROM_RADIUS_KM: Double = 400.0
        public const val REGION_FROM_RADIUS_KM: Double = 60.0
        public const val CITY_FROM_RADIUS_KM: Double = 6.0
        public const val DISTRICT_FROM_RADIUS_KM: Double = 0.8

        /** Le calme après lequel un cadre posé se fait nommer. */
        public const val CALM_MS: Long = 400L

        public fun level(radiusKm: Double): UnifiedMapPlaceLevel = when {
            !radiusKm.isFinite() -> UnifiedMapPlaceLevel.COUNTRY
            radiusKm >= COUNTRY_FROM_RADIUS_KM -> UnifiedMapPlaceLevel.COUNTRY
            radiusKm >= REGION_FROM_RADIUS_KM -> UnifiedMapPlaceLevel.REGION
            radiusKm >= CITY_FROM_RADIUS_KM -> UnifiedMapPlaceLevel.CITY
            radiusKm >= DISTRICT_FROM_RADIUS_KM -> UnifiedMapPlaceLevel.DISTRICT
            else -> UnifiedMapPlaceLevel.LANDMARK
        }

        /** Le grain voulu, les plus larges du plus proche au pays, puis les plus fins du plus proche au lieu d'intérêt. */
        public fun fallbackOrder(level: UnifiedMapPlaceLevel): List<UnifiedMapPlaceLevel> {
            val all = UnifiedMapPlaceLevel.entries
            return listOf(level) + all.filter { it < level }.reversed() + all.filter { it > level }
        }

        public fun resolve(radiusKm: Double, parts: UnifiedMapPlaceParts): UnifiedMapPlaceTitle? {
            val wanted = level(radiusKm)
            val named = fallbackOrder(wanted).firstNotNullOfOrNull { level -> parts.name(level)?.let { UnifiedMapPlaceTitle(level, it) } }
            return named ?: UnifiedMapPlaceParts.said(parts.water)?.let { UnifiedMapPlaceTitle(wanted, it) }
        }

        /** La maille de la mémoire, en degrés : un centre qui bouge sous la maille de son grain ne redemande rien. */
        public fun meshDegrees(level: UnifiedMapPlaceLevel): Double = when (level) {
            UnifiedMapPlaceLevel.COUNTRY -> 1.0
            UnifiedMapPlaceLevel.REGION -> 0.25
            UnifiedMapPlaceLevel.CITY -> 0.05
            UnifiedMapPlaceLevel.DISTRICT -> 0.01
            UnifiedMapPlaceLevel.LANDMARK -> 0.002
        }

        public fun cacheKey(center: GeoPoint, level: UnifiedMapPlaceLevel): String {
            val mesh = meshDegrees(level)
            return "${level.ordinal}:${(center.latitude / mesh).roundToLong()}:${(center.longitude / mesh).roundToLong()}"
        }
    }
}

/** La mémoire des mailles déjà nommées, bornée : au-delà de [CAPACITY], la plus ancienne s'oublie. */
public class UnifiedMapPlaceMemory private constructor(private val known: Map<String, UnifiedMapPlaceParts>) {
    public constructor() : this(emptyMap())

    public val size: Int get() = known.size

    public operator fun get(key: String): UnifiedMapPlaceParts? = known[key]

    public fun keeping(key: String, parts: UnifiedMapPlaceParts): UnifiedMapPlaceMemory {
        val kept = known + (key to parts)
        return UnifiedMapPlaceMemory(if (kept.size > CAPACITY) kept.entries.drop(kept.size - CAPACITY).associate { it.toPair() } else kept)
    }

    public companion object {
        public const val CAPACITY: Int = 120
    }
}

/**
 * Ce que `android.location.Geocoder` rend d'un point, sans rien d'Android : les champs d'`Address` que le titre lit.
 *
 * Écart à iOS (`CLPlacemark`) : `Address` n'a ni `areasOfInterest` ni `ocean` / `inlandWater`. Le lieu d'intérêt se lit
 * dans `featureName`, qui porte aussi bien un numéro de rue, une rue, un code postal ou un plus-code : ces formes sont
 * écartées. Hors de tout pays (`countryCode` absent), `featureName` est le nom de l'étendue d'eau.
 */
public data class UnifiedMapGeocodedAddress(
    val countryName: String? = null,
    val countryCode: String? = null,
    val adminArea: String? = null,
    val subAdminArea: String? = null,
    val locality: String? = null,
    val subLocality: String? = null,
    val featureName: String? = null,
    val thoroughfare: String? = null,
    val subThoroughfare: String? = null,
    val premises: String? = null,
    val postalCode: String? = null,
) {
    public val parts: UnifiedMapPlaceParts
        get() {
            val said = UnifiedMapPlaceParts.Companion::said
            val feature = said(featureName)
            val isAtSea = said(countryCode) == null && said(countryName) == null
            return UnifiedMapPlaceParts(
                country = said(countryName),
                region = said(adminArea) ?: said(subAdminArea),
                city = said(locality) ?: said(subAdminArea),
                district = said(subLocality),
                landmark = (said(premises)?.takeIf(::namesAPlace) ?: feature?.takeIf(::namesAPlace)).takeIf { !isAtSea },
                water = feature.takeIf { isAtSea },
            )
        }

    private fun namesAPlace(name: String): Boolean {
        val elsewhere = listOf(countryName, adminArea, subAdminArea, locality, subLocality, thoroughfare, subThoroughfare, postalCode)
            .mapNotNull(UnifiedMapPlaceParts.Companion::said)
        return name.none(Char::isDigit) && elsewhere.none { it.equals(name, ignoreCase = true) }
    }
}
