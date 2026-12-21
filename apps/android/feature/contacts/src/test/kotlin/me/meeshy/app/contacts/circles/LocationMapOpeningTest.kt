package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.location.SlippyMap
import me.meeshy.sdk.model.relation.SharedLocationsMap
import me.meeshy.sdk.net.NetworkResult
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * Le cadrage d'ouverture de la carte unifiée (#21929), iso `UnifiedMapCamera` (iOS) : jamais (0, 0). Les personnes (et
 * moi avec elles), sinon moi, sinon ma dernière position connue, sinon la région de l'appareil, sinon le monde.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class LocationMapOpeningTest {
    private val paris = GeoPoint(48.8566, 2.3522)
    private val lyon = GeoPoint(45.764, 4.8357)
    private val nullIsland = GeoPoint(0.0, 0.0)

    private fun frame(
        framed: List<GeoPoint> = emptyList(),
        own: GeoPoint? = null,
        lastKnown: GeoPoint? = null,
        country: String? = null,
    ) = LocationMapOpening.frame(framed, own, lastKnown, country, widthDp = 360, heightDp = 740, tileSize = SlippyMap.TILE_SIZE)

    @Test
    fun `sans personne ni position, la carte se pose sur la region de l'appareil, jamais en (0, 0)`() {
        val opening = frame(country = "FR")

        assertThat(opening.center).isNotEqualTo(nullIsland)
        assertThat(opening.center.latitude).isWithin(3.0).of(46.6)
        assertThat(opening.center.longitude).isWithin(4.0).of(2.4)
        assertThat(opening.zoom).isEqualTo(LocationMapOpening.COUNTRY_ZOOM)
        assertThat(opening.rank).isEqualTo(LocationMapFrameRank.REGION)
    }

    @Test
    fun `un pays inconnu de la table ouvre le monde, jamais (0, 0)`() {
        val opening = frame(country = "ZZ")

        assertThat(opening.center).isNotEqualTo(nullIsland)
        assertThat(opening.zoom).isEqualTo(LocationMapOpening.WORLD_ZOOM)
        assertThat(opening.rank).isEqualTo(LocationMapFrameRank.REGION)
    }

    @Test
    fun `ma position fraiche, sans personne, cadre autour de moi a l'echelle d'une ville`() {
        val opening = frame(own = paris, lastKnown = paris, country = "US")

        assertThat(opening.center).isEqualTo(paris)
        assertThat(opening.zoom).isEqualTo(LocationMapOpening.AROUND_ME_ZOOM)
        assertThat(opening.rank).isEqualTo(LocationMapFrameRank.MINE)
    }

    @Test
    fun `une position ancienne vaut mieux que le pays, mais reste provisoire`() {
        val opening = frame(lastKnown = lyon, country = "FR")

        assertThat(opening.center).isEqualTo(lyon)
        assertThat(opening.zoom).isEqualTo(LocationMapOpening.LAST_KNOWN_ZOOM)
        assertThat(opening.rank).isEqualTo(LocationMapFrameRank.REGION)
    }

    @Test
    fun `les personnes localisees se cadrent avec moi`() {
        val opening = frame(framed = listOf(lyon), own = paris, country = "FR")
        val expected = checkNotNull(SharedLocationsMap.fit(listOf(lyon, paris), 360, 740, SlippyMap.TILE_SIZE))

        assertThat(opening.center).isEqualTo(expected.first)
        assertThat(opening.zoom).isEqualTo(expected.second)
        assertThat(opening.rank).isEqualTo(LocationMapFrameRank.PEOPLE)
    }

    @Test
    fun `un cadrage provisoire cede a un meilleur, jamais l'inverse, et jamais apres un geste`() {
        val region = frame(country = "FR")
        val mine = frame(own = paris)
        val people = frame(framed = listOf(lyon))

        assertThat(LocationMapOpening.replaces(current = null, next = region, userMoved = false)).isTrue()
        assertThat(LocationMapOpening.replaces(current = LocationMapFrameRank.REGION, next = mine, userMoved = false)).isTrue()
        assertThat(LocationMapOpening.replaces(current = LocationMapFrameRank.MINE, next = people, userMoved = false)).isTrue()
        assertThat(LocationMapOpening.replaces(current = LocationMapFrameRank.PEOPLE, next = mine, userMoved = false)).isFalse()
        assertThat(LocationMapOpening.replaces(current = LocationMapFrameRank.PEOPLE, next = people, userMoved = false)).isFalse()
        assertThat(LocationMapOpening.replaces(current = LocationMapFrameRank.REGION, next = people, userMoved = true)).isFalse()
    }

    private val dispatcher = StandardTestDispatcher()
    private val scope = TestScope(dispatcher)

    @Before fun setUp() { Dispatchers.setMain(dispatcher) }

    @After fun tearDown() { Dispatchers.resetMain() }

    @Test
    fun `sans rien a cadrer, l'ouverture produit une zone visible et une requete de publications`() = scope.runTest {
        val opening = frame(country = "FR")
        val bounds = SharedLocationsMap.viewport(opening.center, opening.zoom, 360, 740, SlippyMap.TILE_SIZE)
        assertThat(bounds).isNotNull()

        val asked = mutableListOf<Pair<Double, Double>>()
        val vm = MapPublicationsViewModel(
            density = { lat, lng, _, _ -> asked += lat to lng; NetworkResult.Success(emptyList()) },
            posts = { _, _, _ -> NetworkResult.Success(emptyList()) },
            calmMillis = 300L,
        )
        vm.frameChanged(bounds)
        advanceUntilIdle()

        assertThat(asked).hasSize(1)
        assertThat(asked.single().first).isWithin(3.0).of(46.6)
    }
}
