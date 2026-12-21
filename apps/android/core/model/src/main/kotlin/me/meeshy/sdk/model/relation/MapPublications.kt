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
import me.meeshy.sdk.model.PostType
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

/**
 * D'où vient le point d'une publication sur la carte (`geoSource` servi, `postOriginPosition.ts`) : le LIEU que l'auteur a
 * nommé ([PLACE], une épingle précise) ou la VILLE d'où elle est partie ([ORIGIN], une zone diffuse et le nom de la ville,
 * jamais une épingle précise). Absent ou inconnu (publications antérieures) : [PLACE].
 */
public enum class PublicationGeoSource(public val wire: String) {
    PLACE("PLACE"),
    ORIGIN("ORIGIN"),
    ;

    public companion object {
        public fun of(wire: String?): PublicationGeoSource = entries.firstOrNull { it.wire == wire } ?: PLACE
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

    /** La valeur retenue d'une ouverture à l'autre (iso `UnifiedMapPreferences.publicationMode`, iOS). */
    public val storageValue: String get() = name.lowercase()

    public companion object {
        public val DEFAULT: MapPublicationMode = DENSITY

        /** Une valeur retenue qu'on ne reconnaît pas revient à la densité. */
        public fun fromStorage(stored: String?): MapPublicationMode = entries.firstOrNull { it.storageValue == stored } ?: DEFAULT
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
    /** Le lieu nommé ou la ville d'origine : décide d'une épingle précise ou d'une zone. */
    val geoSource: PublicationGeoSource = PublicationGeoSource.PLACE,
    /** La ville d'origine servie (`originCity`), rognée ; `null` si le serveur ne la connaît pas. */
    val originCity: String? = null,
    /** Le pays d'origine servi (`originCountryCode`, ISO alpha-2). */
    val originCountryCode: String? = null,
) {
    /** Une publication placée par sa VILLE : elle se dessine en zone, jamais en épingle précise. */
    public val isOriginZone: Boolean get() = geoSource == PublicationGeoSource.ORIGIN

    /** Le libellé posé sous la zone : la ville, seulement pour une origine. */
    public val zoneLabel: String? get() = originCity.takeIf { isOriginZone }

    /** Le rayon de la zone d'une origine : le grain servi, sinon la cellule CITY (~5,6 km de demi-côté). */
    public val zoneRadiusMeters: Double? get() = if (isOriginZone) haloRadiusMeters ?: CITY_HALF_CELL_METERS else null

    public companion object {
        private const val METERS_PER_DEGREE = 111_320.0
        private const val CITY_HALF_CELL_METERS = 0.1 / 2 * METERS_PER_DEGREE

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
                geoSource = PublicationGeoSource.of(served.text("geoSource")),
                originCity = served.text("originCity"),
                originCountryCode = served.text("originCountryCode")?.takeIf { it.length == 2 }?.uppercase(),
            )
        }

        /** Une chaîne servie, rognée ; `null` pour une clé absente, nulle, vide ou d'un autre type. */
        private fun JsonObject.text(key: String): String? =
            (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()?.takeIf { it.isNotEmpty() }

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
 * QUAND LES ÉPINGLES SE MONTRENT (iso `UnifiedMapPublicationPins`, #21558, #21599, #21600). La passerelle sert au plus
 * une page des publications les plus proches du centre : sur une vue large, des épingles une à une n'en montreraient
 * qu'une poignée là où la densité en compte des centaines. Au-delà de [MAX_RADIUS_KM], le mode épingles pose donc une
 * épingle par zone, qui porte son nombre ; en deçà, les épingles une à une. La densité, mode par défaut, laisse paraître
 * ses épingles au-dessus d'elle sur une vue serrée. La liste lit les publications du cadre à toute échelle.
 */
public object MapPublicationRules {
    /** Le rayon au-delà duquel les épingles une à une cèdent aux épingles de zone : la maille « quartier ». */
    public const val MAX_RADIUS_KM: Double = 5.0

    /** L'antipode terrestre : la borne `MAX_RADIUS_KM` de la passerelle, que la liste ne dépasse jamais. */
    public const val MAX_REQUEST_RADIUS_KM: Double = 20_000.0

    private const val KILOMETERS_PER_DEGREE = 111.32

    /** Les publications du cadre se demandent en mode liste à toute échelle, ailleurs sur une vue serrée. */
    public fun loadsPublications(mode: MapPublicationMode, radiusKm: Double): Boolean =
        mode == MapPublicationMode.LIST || radiusKm <= MAX_RADIUS_KM

    public fun requestedRadiusKm(radiusKm: Double): Double = min(radiusKm, MAX_REQUEST_RADIUS_KM)

    public fun showsPins(mode: MapPublicationMode, radiusKm: Double): Boolean =
        mode != MapPublicationMode.LIST && radiusKm <= MAX_RADIUS_KM

    /** Une épingle par zone, avec son nombre : le mode épingles sur une vue large. */
    public fun showsZonePins(mode: MapPublicationMode, radiusKm: Double): Boolean =
        mode == MapPublicationMode.PINS && radiusKm > MAX_RADIUS_KM

    /** Le mode épingles ne peint jamais de nappe : il montre ses épingles, une à une ou par zone. */
    @Suppress("UNUSED_PARAMETER")
    public fun showsDensity(mode: MapPublicationMode, radiusKm: Double): Boolean = mode != MapPublicationMode.PINS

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

    /** Le type qui nomme la zone (« surtout des réels ») ; `null` à égalité ou sous le seuil : la zone est mêlée. */
    public fun dominant(cell: NearbyDensityCell, enabled: Set<PublicationKind>): PublicationKind? {
        val ranked = litCounts(cell.byType ?: return null, enabled).entries.sortedByDescending { it.value }
        val first = ranked.firstOrNull() ?: return null
        return first.key.takeUnless { ranked.getOrNull(1)?.value == first.value }
    }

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
        val type = when (publication.kind) {
            PublicationKind.POST -> PostType.POST
            PublicationKind.REEL -> PostType.REEL
            PublicationKind.STORY -> PostType.STORY
        }
        return PostShareLink.webLink(publication.id, type)
    }
}

/** Le pas de grille d'une maille, en degrés (miroir du `GRID` de la passerelle) : 1 km ↔ 0,01°. */
public val NearbyDensityCellSize.degrees: Double get() = kilometers / 100.0

/**
 * UNE ZONE DE DENSITÉ (iso `UnifiedMapZone`, #21598) : une cellule et sa maille. La toucher l'ouvre toujours, même servie
 * sans compte : la liste de ses publications se demande sur un rayon qui couvre la cellule, puis se borne à elle.
 */
public data class MapZone(val cell: NearbyDensityCell, val cellSize: NearbyDensityCellSize) {
    public val center: GeoPoint get() = GeoPoint(cell.cellLat, cell.cellLng)

    /** La demi-diagonale de la cellule là où la maille est la plus large (l'équateur), avec une marge. */
    public val radiusKm: Double get() = cellSize.degrees * RADIUS_KM_PER_DEGREE

    /** Les publications de la cellule, pour les types allumés, de la plus proche de son centre à la plus lointaine. */
    public fun publications(served: List<MapPublication>, enabled: Set<PublicationKind>): List<MapPublication> =
        MapPublicationRules.listed(served.filter { MapZones.contains(it.point, cell, cellSize) }, center, enabled)
            .map { it.publication }

    private companion object {
        val RADIUS_KM_PER_DEGREE: Double = 111.32 * kotlin.math.sqrt(2.0) / 2 * 1.02
    }
}

/** Trouver la zone sous un point (iso `UnifiedMapDensityLayout.hit`). */
public object MapZones {
    public fun hit(
        point: GeoPoint,
        cells: List<NearbyDensityCell>,
        cellSize: NearbyDensityCellSize,
        enabled: Set<PublicationKind>,
    ): NearbyDensityCell? = cells.firstOrNull { cell ->
        MapDensity.paint(cell, enabled, peak = 0) != null && contains(point, cell, cellSize)
    }

    /** Bornes semi-ouvertes : le bord sud et le bord ouest appartiennent à la cellule, les deux autres à ses voisines. */
    public fun contains(point: GeoPoint, cell: NearbyDensityCell, cellSize: NearbyDensityCellSize): Boolean {
        val half = cellSize.degrees / 2
        return point.latitude >= cell.cellLat - half && point.latitude < cell.cellLat + half &&
            point.longitude >= cell.cellLng - half && point.longitude < cell.cellLng + half
    }
}

/**
 * UNE ÉPINGLE DE ZONE (iso `UnifiedMapZonePin`, #21599) : une cellule posée en épingle, avec le nombre de ses publications
 * sur les types allumés ; `null` pour une cellule servie sans compte : l'épingle dit « quelque chose ici » sans chiffre.
 */
public data class MapZonePin(val cell: NearbyDensityCell, val count: Int?) {
    public val point: GeoPoint get() = GeoPoint(cell.cellLat, cell.cellLng)
}

public object MapZonePins {
    /** Les cellules que les types allumés peignent, de la plus fournie à la moins fournie. */
    public fun shown(cells: List<NearbyDensityCell>, enabled: Set<PublicationKind>): List<MapZonePin> = cells
        .filter { MapDensity.paint(it, enabled, peak = 0) != null }
        .map { cell -> MapZonePin(cell, cell.byType?.let { MapDensity.peak(listOf(cell), enabled) }) }
        .sortedByDescending { it.count ?: 0 }
}
