package me.meeshy.sdk.model.relation

import kotlin.math.roundToLong
import me.meeshy.sdk.model.NearbyDensityCellSize
import me.meeshy.sdk.model.PlaceCoarseNames
import me.meeshy.sdk.model.location.GeoPoint

/**
 * LE LIEU D'UNE ZONE (#22680), iso `UnifiedMapZoneSheetModel.namingPrecision` et `LocationPlaceNamer` (iOS, #22641) : une
 * zone se nomme à la maille de SA cellule, jamais plus fin — le quartier n'est dit que si la cellule est un quartier ; une
 * région est trop large pour être un lieu. Les noms se gardent pour la session, à la maille (lat/lng au millième).
 */
public object UnifiedMapZonePlace {
    public fun namingPrecision(cellSize: NearbyDensityCellSize): SharedLocationPrecision? = when (cellSize) {
        NearbyDensityCellSize.NEIGHBORHOOD -> SharedLocationPrecision.NEIGHBORHOOD
        NearbyDensityCellSize.CITY -> SharedLocationPrecision.CITY
        NearbyDensityCellSize.REGION -> null
    }

    /** « Alfama, Lisbonne » à la maille du quartier ; « Lisbonne » (ou sa région administrative) à celle de la ville. */
    public fun name(names: PlaceCoarseNames, precision: SharedLocationPrecision): String? {
        val parts = when (precision) {
            SharedLocationPrecision.CITY -> listOf(names.locality?.takeIf { it.isNotBlank() } ?: names.administrativeArea)
            else -> listOf(names.subLocality, names.locality)
        }
        return parts.mapNotNull { it?.trim()?.takeIf(String::isNotEmpty) }.joinToString(", ").ifEmpty { null }
    }

    public fun key(point: GeoPoint, precision: SharedLocationPrecision): String =
        "${precision.name}:${(point.latitude * 1_000).roundToLong()}:${(point.longitude * 1_000).roundToLong()}"
}

/**
 * OÙ S'OUVRE UNE ZONE (#22680), iso `UnifiedMapLayout.zonePlacement` (iOS, #22663, planche § Grand écran) : en panneau à
 * droite quand, la colonne et le panneau posés, la carte garde sa largeur minimale ; sinon en feuille. La bascule dépend de
 * la PLACE LIBRE, jamais de la classe de taille : un écran partagé de tablette est étroit.
 */
public enum class UnifiedMapZonePlacement {
    SHEET,
    PANEL,
    ;

    public companion object {
        public const val COLUMN_MINIMUM_WIDTH: Double = 700.0
        public const val COLUMN_WIDTH: Double = 300.0
        public const val PANEL_WIDTH: Double = 360.0
        public const val MAP_MINIMUM_WIDTH: Double = 360.0

        public fun of(widthDp: Double): UnifiedMapZonePlacement {
            if (widthDp < COLUMN_MINIMUM_WIDTH) return SHEET
            return if (widthDp - COLUMN_WIDTH - PANEL_WIDTH >= MAP_MINIMUM_WIDTH) PANEL else SHEET
        }
    }
}
