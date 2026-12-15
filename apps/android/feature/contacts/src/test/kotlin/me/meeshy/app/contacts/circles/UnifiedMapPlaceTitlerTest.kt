package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.location.SlippyMap
import me.meeshy.sdk.model.relation.SharedLocationBounds
import me.meeshy.sdk.model.relation.SharedLocationsMap
import me.meeshy.sdk.model.relation.UnifiedMapPlaceLevel
import me.meeshy.sdk.model.relation.UnifiedMapPlaceParts
import me.meeshy.sdk.model.relation.UnifiedMapPlaceTitle
import org.junit.Test

/** Le titreur de la carte (#24074) : calme de 400 ms, annulation, mémoire par maille, dernier titre gardé. */
@OptIn(ExperimentalCoroutinesApi::class)
class UnifiedMapPlaceTitlerTest {

    private val paris = GeoPoint(48.8566, 2.3522)
    private val lyon = GeoPoint(45.7640, 4.8357)
    private val parts = UnifiedMapPlaceParts(country = "France", region = "Île-de-France", city = "Paris", district = "Le Marais")

    private class Geocoder(var answer: (GeoPoint) -> UnifiedMapPlaceParts?) : UnifiedMapPlaceGeocoding {
        val asked = mutableListOf<GeoPoint>()
        var gate: CompletableDeferred<Unit>? = null

        override suspend fun parts(point: GeoPoint): UnifiedMapPlaceParts? {
            asked += point
            gate?.await()
            return answer(point)
        }
    }

    private fun frame(center: GeoPoint, zoom: Int): SharedLocationBounds? =
        SharedLocationsMap.viewport(center, zoom, 400, 800, SlippyMap.TILE_SIZE)

    private fun TestScope.titler(geocoder: Geocoder) = UnifiedMapPlaceTitler(geocoder, backgroundScope)

    @Test
    fun `rien ne se demande avant 400 ms de calme, puis le titre se pose au grain du cadre`() = runTest {
        val geocoder = Geocoder { parts }
        val titler = titler(geocoder)

        titler.moved(frame(paris, 12))
        advanceTimeBy(399)
        runCurrent()
        assertThat(geocoder.asked).isEmpty()
        assertThat(titler.title.value).isNull()

        advanceTimeBy(2)
        runCurrent()
        assertThat(geocoder.asked).hasSize(1)
        assertThat(titler.title.value?.text).isAnyOf("Paris", "Le Marais")
    }

    @Test
    fun `un cadre plus recent annule l'attente du precedent`() = runTest {
        val geocoder = Geocoder { point -> if (point.latitude > 47) parts else parts.copy(city = "Lyon", district = null) }
        val titler = titler(geocoder)

        titler.moved(frame(paris, 11))
        advanceTimeBy(300)
        titler.moved(frame(lyon, 11))
        advanceTimeBy(401)
        runCurrent()

        assertThat(geocoder.asked).hasSize(1)
        assertThat(titler.title.value).isEqualTo(UnifiedMapPlaceTitle(UnifiedMapPlaceLevel.CITY, "Lyon"))
    }

    @Test
    fun `une reponse en retard ne se publie pas, mais sa maille se garde`() = runTest {
        val gate = CompletableDeferred<Unit>()
        val geocoder = Geocoder { point -> if (point.latitude > 47) parts else parts.copy(city = "Lyon", district = null) }
        geocoder.gate = gate
        val titler = titler(geocoder)

        titler.moved(frame(paris, 11))
        advanceTimeBy(401)
        runCurrent()
        geocoder.gate = null
        titler.moved(frame(lyon, 11))
        advanceTimeBy(401)
        runCurrent()
        assertThat(titler.title.value?.text).isEqualTo("Lyon")

        gate.complete(Unit)
        runCurrent()
        assertThat(titler.title.value?.text).isEqualTo("Lyon")
    }

    @Test
    fun `une maille deja nommee repond tout de suite, sans redemander`() = runTest {
        val geocoder = Geocoder { parts }
        val titler = titler(geocoder)
        titler.moved(frame(paris, 11))
        advanceTimeBy(401)
        runCurrent()

        titler.moved(frame(lyon, 11))
        advanceTimeBy(401)
        runCurrent()
        titler.moved(frame(paris, 11))

        assertThat(titler.title.value?.text).isEqualTo("Paris")
        assertThat(geocoder.asked).hasSize(2)
    }

    @Test
    fun `hors ligne ou en echec, le dernier titre reste`() = runTest {
        val geocoder = Geocoder { parts }
        val titler = titler(geocoder)
        titler.moved(frame(paris, 11))
        advanceTimeBy(401)
        runCurrent()
        assertThat(titler.title.value?.text).isEqualTo("Paris")

        geocoder.answer = { null }
        titler.moved(frame(lyon, 11))
        advanceTimeBy(401)
        runCurrent()
        assertThat(titler.title.value?.text).isEqualTo("Paris")

        geocoder.answer = { error("geocodeur en panne") }
        titler.moved(frame(GeoPoint(43.2965, 5.3698), 11))
        advanceTimeBy(401)
        runCurrent()
        assertThat(titler.title.value?.text).isEqualTo("Paris")
    }

    @Test
    fun `un cadre illisible ne change rien`() = runTest {
        val geocoder = Geocoder { parts }
        val titler = titler(geocoder)

        titler.moved(null)
        advanceTimeBy(1_000)
        runCurrent()

        assertThat(geocoder.asked).isEmpty()
        assertThat(titler.title.value).isNull()
    }
}
