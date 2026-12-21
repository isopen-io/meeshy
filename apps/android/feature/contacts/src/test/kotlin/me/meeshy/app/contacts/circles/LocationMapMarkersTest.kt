package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import org.junit.Test

/**
 * CE QUE PORTE CHAQUE POINT DE LA SCÈNE (#21929). La nappe de densité s'ancre au CENTRE de la vue ; « ma position » fait voler
 * la carte exactement sur moi, donc mon point devient le centre. Mesuré sur le S8 le 2026-12-06 : la nappe prenait la place et
 * mon épingle disparaissait au moment même où la carte venait sur moi.
 */
class LocationMapMarkersTest {
    private val center = GeoPoint(48.92, 2.25)
    private val elsewhere = GeoPoint(45.0, 4.0)

    @Test
    fun `mon point au centre porte la nappe ET mon épingle, une seule fois`() {
        val points = LocationMapMarkers.points(center = center, showsDensity = true, zones = emptyList(), publications = emptyList(), own = center, people = emptyList())

        assertThat(points).containsExactly(center)
        assertThat(LocationMapMarkers.carries(center, center = center, showsDensity = true, own = center))
            .containsExactly(LocationMapMarker.DENSITY, LocationMapMarker.OWN).inOrder()
    }

    @Test
    fun `hors du centre, mon point ne porte que mon épingle`() {
        val points = LocationMapMarkers.points(center = center, showsDensity = true, zones = emptyList(), publications = emptyList(), own = elsewhere, people = emptyList())

        assertThat(points).containsExactly(center, elsewhere).inOrder()
        assertThat(LocationMapMarkers.carries(elsewhere, center = center, showsDensity = true, own = elsewhere))
            .containsExactly(LocationMapMarker.OWN)
    }

    @Test
    fun `sans nappe, le centre n'est pas un point de la scène`() {
        val points = LocationMapMarkers.points(center = center, showsDensity = false, zones = emptyList(), publications = emptyList(), own = null, people = listOf(elsewhere))

        assertThat(points).containsExactly(elsewhere)
        assertThat(LocationMapMarkers.carries(elsewhere, center = center, showsDensity = false, own = null))
            .containsExactly(LocationMapMarker.OTHERS)
    }

    @Test
    fun `l'ordre de pose garde zones, publications, moi puis les personnes au-dessus`() {
        val zone = GeoPoint(1.0, 1.0)
        val publication = GeoPoint(2.0, 2.0)
        val person = GeoPoint(3.0, 3.0)
        val points = LocationMapMarkers.points(center = center, showsDensity = true, zones = listOf(zone), publications = listOf(publication), own = elsewhere, people = listOf(person))

        assertThat(points).containsExactly(center, zone, publication, elsewhere, person).inOrder()
    }

    @Test
    fun `le trait vers la personne choisie s'ancre au centre, sous les epingles, meme sans nappe (#22681)`() {
        val person = GeoPoint(3.0, 3.0)
        val points = LocationMapMarkers.points(
            center = center, showsDensity = false, zones = emptyList(), publications = emptyList(), own = elsewhere,
            people = listOf(person), showsTrace = true,
        )

        assertThat(points).containsExactly(center, elsewhere, person).inOrder()
        assertThat(LocationMapMarkers.carries(center, center = center, showsDensity = false, own = elsewhere, showsTrace = true))
            .containsExactly(LocationMapMarker.TRACE)
    }

    @Test
    fun `au centre, la nappe passe sous le trait, et le trait sous mon epingle (#22681)`() {
        assertThat(LocationMapMarkers.carries(center, center = center, showsDensity = true, own = center, showsTrace = true))
            .containsExactly(LocationMapMarker.DENSITY, LocationMapMarker.TRACE, LocationMapMarker.OWN).inOrder()
    }
}
