package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.NearbyDensityCellSize
import me.meeshy.sdk.model.PlaceCoarseNames
import me.meeshy.sdk.model.location.GeoPoint
import org.junit.Test

/**
 * LE LIEU D'UNE ZONE ET SA PLACE SUR GRAND ÉCRAN (#22680) — miroir de `UnifiedMapZoneSheetModel.namingPrecision`,
 * `LocationPlaceNamer` et `UnifiedMapLayout.zonePlacement` (iOS, #22641, #22663).
 */
class UnifiedMapZonePlaceTest {
    private val names = PlaceCoarseNames(subLocality = "Alfama", locality = "Lisbonne", administrativeArea = "Lisboa", country = "Portugal")

    @Test
    fun `une zone se nomme a la maille de sa cellule, une region est trop large pour etre un lieu`() {
        assertThat(UnifiedMapZonePlace.namingPrecision(NearbyDensityCellSize.NEIGHBORHOOD)).isEqualTo(SharedLocationPrecision.NEIGHBORHOOD)
        assertThat(UnifiedMapZonePlace.namingPrecision(NearbyDensityCellSize.CITY)).isEqualTo(SharedLocationPrecision.CITY)
        assertThat(UnifiedMapZonePlace.namingPrecision(NearbyDensityCellSize.REGION)).isNull()
    }

    @Test
    fun `a la maille du quartier, le quartier puis la ville`() {
        assertThat(UnifiedMapZonePlace.name(names, SharedLocationPrecision.NEIGHBORHOOD)).isEqualTo("Alfama, Lisbonne")
    }

    @Test
    fun `a la maille de la ville, jamais le quartier`() {
        assertThat(UnifiedMapZonePlace.name(names, SharedLocationPrecision.CITY)).isEqualTo("Lisbonne")
        assertThat(UnifiedMapZonePlace.name(names.copy(locality = null), SharedLocationPrecision.CITY)).isEqualTo("Lisboa")
    }

    @Test
    fun `sans nom servi a cette maille, aucun lieu`() {
        assertThat(UnifiedMapZonePlace.name(PlaceCoarseNames(country = "Portugal"), SharedLocationPrecision.NEIGHBORHOOD)).isNull()
        assertThat(UnifiedMapZonePlace.name(PlaceCoarseNames(subLocality = " ", locality = ""), SharedLocationPrecision.NEIGHBORHOOD)).isNull()
    }

    @Test
    fun `deux points de la meme maille partagent leur nom en memoire, une autre maille non`() {
        val here = GeoPoint(38.71104, -9.13002)
        val nextDoor = GeoPoint(38.71101, -9.13004)

        assertThat(UnifiedMapZonePlace.key(here, SharedLocationPrecision.NEIGHBORHOOD))
            .isEqualTo(UnifiedMapZonePlace.key(nextDoor, SharedLocationPrecision.NEIGHBORHOOD))
        assertThat(UnifiedMapZonePlace.key(here, SharedLocationPrecision.NEIGHBORHOOD))
            .isNotEqualTo(UnifiedMapZonePlace.key(here, SharedLocationPrecision.CITY))
    }

    // Le panneau à droite

    @Test
    fun `la zone s'ouvre en panneau quand la carte garde 360 a cote de la colonne et du panneau`() {
        assertThat(UnifiedMapZonePlacement.of(widthDp = 1_020.0)).isEqualTo(UnifiedMapZonePlacement.PANEL)
        assertThat(UnifiedMapZonePlacement.of(widthDp = 1_280.0)).isEqualTo(UnifiedMapZonePlacement.PANEL)
    }

    @Test
    fun `sinon elle s'ouvre en feuille, sur telephone comme sur une tablette etroite`() {
        assertThat(UnifiedMapZonePlacement.of(widthDp = 1_019.0)).isEqualTo(UnifiedMapZonePlacement.SHEET)
        assertThat(UnifiedMapZonePlacement.of(widthDp = 800.0)).isEqualTo(UnifiedMapZonePlacement.SHEET)
        assertThat(UnifiedMapZonePlacement.of(widthDp = 411.0)).isEqualTo(UnifiedMapZonePlacement.SHEET)
    }
}
