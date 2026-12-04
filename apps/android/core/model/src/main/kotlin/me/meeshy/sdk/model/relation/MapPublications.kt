package me.meeshy.sdk.model.relation

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import me.meeshy.sdk.model.NearbyDensityByType
import me.meeshy.sdk.model.NearbyDensityCell
import me.meeshy.sdk.model.NearbyDensityCellSize
import me.meeshy.sdk.model.PostShareLink
import me.meeshy.sdk.model.location.GeoPoint

/** Les types de publication que la carte teinte (iso `PublicationKind` du SDK iOS) : un statut n'a pas de couche. */
public enum class PublicationKind(public val wire: String) {
    POST("POST"),
    REEL("REEL"),
    STORY("STORY"),
    ;

    public companion object {
        public fun of(wire: String?): PublicationKind? = entries.firstOrNull { it.wire == wire }
    }
}

/** Ce que la couche publications montre ; le bouton d'affichage la fait tourner (iso `UnifiedMapPublicationMode`). */
public enum class MapPublicationMode {
    DENSITY,
    PINS,
    LIST,
    ;

    public val next: MapPublicationMode
        get() = when (this) {
            DENSITY -> PINS
            PINS -> LIST
            LIST -> DENSITY
        }

    public companion object {
        public val DEFAULT: MapPublicationMode = DENSITY
    }
}

/**
 * UNE ÉPINGLE DE PUBLICATION (iso `UnifiedMapPublicationPin`) : son type et le point que son AUTEUR a consenti à rendre
 * trouvable (`geoPoint`, déjà quantifié au grain de `geoPrecision`), jamais le badge de lieu (`location`), qui n'est pas ce
 * que l'auteur a rendu trouvable. Ni auteur ni texte : l'auteur n'apparaît qu'en ouvrant la publication.
 */
public data class MapPublication(
    val id: String,
    val kind: PublicationKind,
    val point: GeoPoint,
    /** Le rayon du grain choisi par l'auteur ; `null` pour un point exact ou un grain non servi. */
    val haloRadiusMeters: Double?,
    /** La distance servie par la passerelle au point cherché ; `null` si elle ne l'a pas dite (jamais 0). */
    val distanceMeters: Double?,
) {
    public companion object {
        private const val METERS_PER_DEGREE = 111_320.0

        /**
         * Une publication de `GET /social/posts?scope=nearby`, ou `null` sans point consenti lisible ou pour un type sans
         * couche. Tolérant : un `geoPoint` d'une forme inattendue retire SA publication, jamais la page entière. GeoJSON
         * écrit la longitude EN PREMIER.
         */
        public fun from(served: JsonObject): MapPublication? {
            val id = (served["id"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
            val kind = PublicationKind.of((served["type"] as? JsonPrimitive)?.content) ?: return null
            val coordinates = ((served["geoPoint"] as? JsonObject)?.get("coordinates") as? JsonArray) ?: return null
            val longitude = (coordinates.getOrNull(0) as? JsonPrimitive)?.doubleOrNull ?: return null
            val latitude = (coordinates.getOrNull(1) as? JsonPrimitive)?.doubleOrNull ?: return null
            if (latitude !in -90.0..90.0 || longitude !in -180.0..180.0) return null
            return MapPublication(
                id = id,
                kind = kind,
                point = GeoPoint(latitude, longitude),
                haloRadiusMeters = gridDegrees((served["geoPrecision"] as? JsonPrimitive)?.content)?.let { it / 2 * METERS_PER_DEGREE },
                distanceMeters = (served["distanceMeters"] as? JsonPrimitive)?.doubleOrNull,
            )
        }

        private fun gridDegrees(precision: String?): Double? = when (precision) {
            "NEIGHBORHOOD" -> 0.01
            "CITY" -> 0.1
            "REGION" -> 1.0
            else -> null
        }
    }
}

/** Une publication de la liste, et sa distance au centre de la vue. */
public data class MapListedPublication(val publication: MapPublication, val distanceMeters: Double)

/**
 * QUAND LES ÉPINGLES SE MONTRENT (iso `UnifiedMapPublicationPins`, #21558). La passerelle sert au plus une page des
 * publications les plus proches du centre : sur une vue large, des épingles n'en montreraient qu'une poignée là où la
 * densité en annonce des centaines. Au-delà de [MAX_RADIUS_KM], la carte garde la densité seule ; en deçà, la densité (le
 * mode par défaut) laisse paraître ses épingles au-dessus d'elle, et la liste lit ces mêmes publications.
 */
public object MapPublicationRules {
    /** Le rayon au-delà duquel les épingles cèdent à la densité : la maille « quartier » de la passerelle. */
    public const val MAX_RADIUS_KM: Double = 5.0

    private const val KILOMETERS_PER_DEGREE = 111.32

    public fun loadsPublications(radiusKm: Double): Boolean = radiusKm <= MAX_RADIUS_KM

    public fun showsPins(mode: MapPublicationMode, radiusKm: Double): Boolean =
        mode != MapPublicationMode.LIST && loadsPublications(radiusKm)

    public fun showsDensity(mode: MapPublicationMode, radiusKm: Double): Boolean =
        mode != MapPublicationMode.PINS || radiusKm > MAX_RADIUS_KM

    /** La maille que la passerelle sait servir pour ce rayon (iso `NearbyDensityCellSize.forRadius`). */
    public fun cellSize(radiusKm: Double): NearbyDensityCellSize = when {
        radiusKm <= 5.0 -> NearbyDensityCellSize.NEIGHBORHOOD
        radiusKm <= 50.0 -> NearbyDensityCellSize.CITY
        else -> NearbyDensityCellSize.REGION
    }

    /** Le rayon d'une emprise : la moitié de sa plus grande étendue au sol (iso `UnifiedMapFrame(viewport:)`). */
    public fun radiusKm(bounds: SharedLocationBounds): Double {
        val centerLatitude = (bounds.minLatitude + bounds.maxLatitude) / 2
        val latitudeKm = (bounds.maxLatitude - bounds.minLatitude) * KILOMETERS_PER_DEGREE
        val narrowing = max(0.01, cos(centerLatitude * PI / 180))
        val longitudeKm = (bounds.maxLongitude - bounds.minLongitude) * KILOMETERS_PER_DEGREE * narrowing
        return max(latitudeKm, longitudeKm) / 2
    }

    public fun center(bounds: SharedLocationBounds): GeoPoint =
        GeoPoint((bounds.minLatitude + bounds.maxLatitude) / 2, (bounds.minLongitude + bounds.maxLongitude) / 2)

    /** Les publications que la liste lit : types allumés, de la plus proche du centre de la vue à la plus lointaine. */
    public fun listed(
        publications: List<MapPublication>,
        center: GeoPoint,
        enabled: Set<PublicationKind>,
    ): List<MapListedPublication> = publications
        .filter { it.kind in enabled }
        .map {
            MapListedPublication(
                it,
                LocationMapRules.distanceMeters(center.latitude, center.longitude, it.point.latitude, it.point.longitude),
            )
        }
        .sortedBy { it.distanceMeters }
}

/** Ce qu'une cellule peint : la part de chaque type allumé et une intensité de 0 à 1, ou un neutre sous le seuil. */
public sealed interface MapDensityPaint {
    public data class Typed(val shares: Map<PublicationKind, Double>, val intensity: Double) : MapDensityPaint

    public data object Neutral : MapDensityPaint
}

/** LA DENSITÉ DES PUBLICATIONS (iso `UnifiedMapDensity`). */
public object MapDensity {
    /**
     * `null` : la cellule ne se peint pas. Une cellule masquée n'a pas de type : elle ne se montre que tous les types
     * allumés, et se retire dès qu'un filtre est posé (elle ne peut se réclamer d'aucun).
     */
    public fun paint(cell: NearbyDensityCell, enabled: Set<PublicationKind>, peak: Int): MapDensityPaint? {
        val byType = cell.byType ?: return if (enabled.size == PublicationKind.entries.size) MapDensityPaint.Neutral else null
        val lit = litCounts(byType, enabled)
        val sum = lit.values.sum()
        if (sum <= 0) return null
        val shares = lit.mapValues { it.value.toDouble() / sum }
        val intensity = if (peak > 0) min(1.0, sum.toDouble() / peak) else 1.0
        return MapDensityPaint.Typed(shares, intensity)
    }

    /** Plus la zone compte de publications, plus elle est vive, de 0,2 à 0,95. */
    public fun vividness(intensity: Double): Double = 0.2 + 0.75 * min(1.0, max(0.0, intensity))

    /** Le compte le plus haut parmi les cellules typées, sur les types allumés seulement. */
    public fun peak(cells: List<NearbyDensityCell>, enabled: Set<PublicationKind>): Int =
        cells.mapNotNull { it.byType }.maxOfOrNull { litCounts(it, enabled).values.sum() } ?: 0

    private fun litCounts(byType: NearbyDensityByType, enabled: Set<PublicationKind>): Map<PublicationKind, Int> =
        mapOf(PublicationKind.POST to byType.post, PublicationKind.REEL to byType.reel, PublicationKind.STORY to byType.story)
            .filter { (kind, count) -> kind in enabled && count > 0 }
}

/** La teinte d'une cellule, composantes de 0 à 1 (iso `UnifiedMapDensityPalette.tint`). */
public data class MapDensityTint(val red: Double, val green: Double, val blue: Double, val alpha: Double) {
    public companion object {
        /** L'opacité d'une zone sous le seuil : visible, jamais plus vive qu'une zone typée. */
        public const val NEUTRAL_ALPHA: Double = 0.22

        public fun of(paint: MapDensityPaint): MapDensityTint = when (paint) {
            MapDensityPaint.Neutral -> hex(0x9CA3AF, NEUTRAL_ALPHA)
            is MapDensityPaint.Typed -> {
                val weight = paint.shares.values.sum()
                if (weight <= 0) {
                    of(MapDensityPaint.Neutral)
                } else {
                    PublicationKind.entries.fold(MapDensityTint(0.0, 0.0, 0.0, MapDensity.vividness(paint.intensity))) { sum, kind ->
                        val share = (paint.shares[kind] ?: 0.0) / weight
                        val hue = color(kind)
                        sum.copy(red = sum.red + hue.red * share, green = sum.green + hue.green * share, blue = sum.blue + hue.blue * share)
                    }
                }
            }
        }

        public fun color(kind: PublicationKind): MapDensityTint = when (kind) {
            PublicationKind.POST -> hex(0x6366F1, 1.0)
            PublicationKind.REEL -> hex(0xEC4899, 1.0)
            PublicationKind.STORY -> hex(0x22D3EE, 1.0)
        }

        private fun hex(value: Int, alpha: Double): MapDensityTint =
            MapDensityTint(((value shr 16) and 0xFF) / 255.0, ((value shr 8) and 0xFF) / 255.0, (value and 0xFF) / 255.0, alpha)
    }
}

/**
 * LE DÉGRADÉ DIFFUS (iso `UnifiedMapDensityDiffusion`, #21558) : une cellule se peint en halo, pleine au cœur et éteinte
 * au bord. Le cœur garde sa teinte et la portée reste sous la cellule : chaque zone se lit comme un lieu, jamais comme un
 * voile uniforme.
 */
public object MapDensityDiffusion {
    public data class Stop(val location: Double, val alpha: Double)

    /** La portée d'un halo, en côtés de cellule depuis son centre. */
    public const val REACH_IN_CELLS: Double = 0.75

    public fun stops(alpha: Double): List<Stop> = listOf(
        Stop(0.0, alpha),
        Stop(0.4, alpha * 0.92),
        Stop(0.75, alpha * 0.45),
        Stop(1.0, 0.0),
    )
}

/**
 * L'adresse qui ouvre une publication de la carte dans l'application : le lien que chaque client partage, que la
 * navigation reçoit déjà (un réel ouvre les réels, une story et un post ouvrent leur détail).
 */
public object MapPublicationLink {
    public fun of(publication: MapPublication): String {
        val segment = when (publication.kind) {
            PublicationKind.POST -> PostShareLink.CANONICAL_SEGMENT
            PublicationKind.REEL -> "reel"
            PublicationKind.STORY -> "story"
        }
        return "https://${PostShareLink.WEB_HOST}/$segment/${publication.id}"
    }
}
