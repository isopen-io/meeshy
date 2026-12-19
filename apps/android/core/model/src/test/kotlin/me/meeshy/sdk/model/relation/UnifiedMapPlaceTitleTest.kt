package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import org.junit.Test

/** Le titre de lieu de la carte (#24074) : le grain se lit au rayon du cadre, et un grain sans nom cède au plus large. */
class UnifiedMapPlaceTitleTest {

    private val paris = UnifiedMapPlaceParts(
        country = "France",
        region = "Île-de-France",
        city = "Paris",
        district = "Le Marais",
        landmark = "Place des Vosges",
    )

    @Test
    fun `le grain suit le rayon du cadre, aux seuils d'iOS`() {
        assertThat(UnifiedMapPlaceTitle.level(2_000.0)).isEqualTo(UnifiedMapPlaceLevel.COUNTRY)
        assertThat(UnifiedMapPlaceTitle.level(400.0)).isEqualTo(UnifiedMapPlaceLevel.COUNTRY)
        assertThat(UnifiedMapPlaceTitle.level(399.9)).isEqualTo(UnifiedMapPlaceLevel.REGION)
        assertThat(UnifiedMapPlaceTitle.level(60.0)).isEqualTo(UnifiedMapPlaceLevel.REGION)
        assertThat(UnifiedMapPlaceTitle.level(59.9)).isEqualTo(UnifiedMapPlaceLevel.CITY)
        assertThat(UnifiedMapPlaceTitle.level(6.0)).isEqualTo(UnifiedMapPlaceLevel.CITY)
        assertThat(UnifiedMapPlaceTitle.level(5.9)).isEqualTo(UnifiedMapPlaceLevel.DISTRICT)
        assertThat(UnifiedMapPlaceTitle.level(0.8)).isEqualTo(UnifiedMapPlaceLevel.DISTRICT)
        assertThat(UnifiedMapPlaceTitle.level(0.79)).isEqualTo(UnifiedMapPlaceLevel.LANDMARK)
        assertThat(UnifiedMapPlaceTitle.level(0.0)).isEqualTo(UnifiedMapPlaceLevel.LANDMARK)
    }

    @Test
    fun `un rayon illisible se lit comme le pays`() {
        assertThat(UnifiedMapPlaceTitle.level(Double.NaN)).isEqualTo(UnifiedMapPlaceLevel.COUNTRY)
        assertThat(UnifiedMapPlaceTitle.level(Double.POSITIVE_INFINITY)).isEqualTo(UnifiedMapPlaceLevel.COUNTRY)
    }

    @Test
    fun `chaque grain nomme son champ`() {
        assertThat(UnifiedMapPlaceTitle.resolve(900.0, paris)).isEqualTo(UnifiedMapPlaceTitle(UnifiedMapPlaceLevel.COUNTRY, "France"))
        assertThat(UnifiedMapPlaceTitle.resolve(120.0, paris)?.text).isEqualTo("Île-de-France")
        assertThat(UnifiedMapPlaceTitle.resolve(12.0, paris)?.text).isEqualTo("Paris")
        assertThat(UnifiedMapPlaceTitle.resolve(2.0, paris)?.text).isEqualTo("Le Marais")
        assertThat(UnifiedMapPlaceTitle.resolve(0.3, paris)?.text).isEqualTo("Place des Vosges")
    }

    @Test
    fun `un quartier sans nom cede a la ville, puis au plus large`() {
        val parts = paris.copy(district = null)
        assertThat(UnifiedMapPlaceTitle.resolve(2.0, parts)).isEqualTo(UnifiedMapPlaceTitle(UnifiedMapPlaceLevel.CITY, "Paris"))
        assertThat(UnifiedMapPlaceTitle.resolve(0.3, parts.copy(landmark = " ", city = ""))?.text).isEqualTo("Île-de-France")
    }

    @Test
    fun `sans rien de plus large, le grain plus fin le plus proche`() {
        val parts = UnifiedMapPlaceParts(city = "Douala", district = "Akwa")
        assertThat(UnifiedMapPlaceTitle.resolve(900.0, parts)).isEqualTo(UnifiedMapPlaceTitle(UnifiedMapPlaceLevel.CITY, "Douala"))
        assertThat(UnifiedMapPlaceTitle.resolve(120.0, parts)?.text).isEqualTo("Douala")
    }

    @Test
    fun `l'ordre des replis part du grain voulu, remonte, puis descend`() {
        assertThat(UnifiedMapPlaceTitle.fallbackOrder(UnifiedMapPlaceLevel.CITY)).containsExactly(
            UnifiedMapPlaceLevel.CITY,
            UnifiedMapPlaceLevel.REGION,
            UnifiedMapPlaceLevel.COUNTRY,
            UnifiedMapPlaceLevel.DISTRICT,
            UnifiedMapPlaceLevel.LANDMARK,
        ).inOrder()
    }

    @Test
    fun `en mer, l'etendue d'eau, au grain voulu`() {
        val sea = UnifiedMapPlaceParts(water = "Océan Atlantique")
        assertThat(UnifiedMapPlaceTitle.resolve(900.0, sea)).isEqualTo(UnifiedMapPlaceTitle(UnifiedMapPlaceLevel.COUNTRY, "Océan Atlantique"))
        assertThat(UnifiedMapPlaceTitle.resolve(900.0, paris.copy(water = "Seine"))?.text).isEqualTo("France")
    }

    @Test
    fun `sans aucun nom, aucun titre`() {
        assertThat(UnifiedMapPlaceTitle.resolve(12.0, UnifiedMapPlaceParts())).isNull()
    }

    @Test
    fun `un nom est rogne de ses blancs`() {
        assertThat(UnifiedMapPlaceTitle.resolve(12.0, UnifiedMapPlaceParts(city = "  Lyon \n"))?.text).isEqualTo("Lyon")
    }

    @Test
    fun `la maille de la memoire suit le grain`() {
        assertThat(UnifiedMapPlaceLevel.entries.map(UnifiedMapPlaceTitle::meshDegrees))
            .containsExactly(1.0, 0.25, 0.05, 0.01, 0.002).inOrder()
    }

    @Test
    fun `un centre qui bouge sous la maille garde sa cle, au dela il en change`() {
        val city = UnifiedMapPlaceLevel.CITY
        val key = UnifiedMapPlaceTitle.cacheKey(GeoPoint(48.86, 2.35), city)
        assertThat(UnifiedMapPlaceTitle.cacheKey(GeoPoint(48.87, 2.36), city)).isEqualTo(key)
        assertThat(UnifiedMapPlaceTitle.cacheKey(GeoPoint(48.95, 2.35), city)).isNotEqualTo(key)
        assertThat(UnifiedMapPlaceTitle.cacheKey(GeoPoint(48.86, 2.35), UnifiedMapPlaceLevel.DISTRICT)).isNotEqualTo(key)
    }

    @Test
    fun `la memoire rend ce qu'elle a garde et oublie la plus ancienne maille au dela de sa borne`() {
        val filled = (0..UnifiedMapPlaceMemory.CAPACITY).fold(UnifiedMapPlaceMemory()) { memory, index ->
            memory.keeping("k$index", UnifiedMapPlaceParts(city = "v$index"))
        }
        assertThat(filled.size).isEqualTo(UnifiedMapPlaceMemory.CAPACITY)
        assertThat(UnifiedMapPlaceMemory.CAPACITY).isEqualTo(120)
        assertThat(filled["k0"]).isNull()
        assertThat(filled["k1"]?.city).isEqualTo("v1")
        assertThat(filled["k120"]?.city).isEqualTo("v120")
    }

    @Test
    fun `regarder une maille connue ne la duplique pas`() {
        val memory = UnifiedMapPlaceMemory().keeping("a", UnifiedMapPlaceParts(city = "A")).keeping("a", UnifiedMapPlaceParts(city = "B"))
        assertThat(memory.size).isEqualTo(1)
        assertThat(memory["a"]?.city).isEqualTo("B")
    }

    @Test
    fun `l'adresse du geocodeur Android se range sur les cinq grains`() {
        val parts = UnifiedMapGeocodedAddress(
            countryName = "France",
            countryCode = "FR",
            adminArea = "Île-de-France",
            subAdminArea = "Paris",
            locality = "Paris",
            subLocality = "4e Arrondissement",
            featureName = "Place des Vosges",
            thoroughfare = "Rue de Birague",
        ).parts
        assertThat(parts).isEqualTo(
            UnifiedMapPlaceParts(
                country = "France",
                region = "Île-de-France",
                city = "Paris",
                district = "4e Arrondissement",
                landmark = "Place des Vosges",
            ),
        )
    }

    @Test
    fun `sans region ni ville, le departement les remplace`() {
        val parts = UnifiedMapGeocodedAddress(countryName = "France", countryCode = "FR", subAdminArea = "Finistère").parts
        assertThat(parts.region).isEqualTo("Finistère")
        assertThat(parts.city).isEqualTo("Finistère")
    }

    @Test
    fun `un numero de rue, une rue ou un nom deja dit n'est pas un lieu d'interet`() {
        val base = UnifiedMapGeocodedAddress(countryName = "France", countryCode = "FR", locality = "Paris", thoroughfare = "Rue de Rivoli", subThoroughfare = "12", postalCode = "75004")
        assertThat(base.copy(featureName = "12").parts.landmark).isNull()
        assertThat(base.copy(featureName = "12 bis").parts.landmark).isNull()
        assertThat(base.copy(featureName = "Rue de Rivoli").parts.landmark).isNull()
        assertThat(base.copy(featureName = "Paris").parts.landmark).isNull()
        assertThat(base.copy(featureName = "75004").parts.landmark).isNull()
        assertThat(base.copy(featureName = "8FW4V9RC+2X").parts.landmark).isNull()
        assertThat(base.copy(featureName = "Hôtel de Ville").parts.landmark).isEqualTo("Hôtel de Ville")
    }

    @Test
    fun `hors de tout pays, le nom rendu est l'etendue d'eau`() {
        val parts = UnifiedMapGeocodedAddress(featureName = "Océan Atlantique Nord").parts
        assertThat(parts.water).isEqualTo("Océan Atlantique Nord")
        assertThat(parts.landmark).isNull()
    }
}
