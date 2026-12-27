package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.model.NearbyDensityByType
import me.meeshy.sdk.model.NearbyDensityCell
import me.meeshy.sdk.model.NearbyDensityCellSize
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.MapPublication
import me.meeshy.sdk.model.relation.MapPublicationMode
import me.meeshy.sdk.model.relation.MapZone
import me.meeshy.sdk.model.relation.PublicationKind
import me.meeshy.sdk.model.relation.SharedLocationBounds
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.post.NearbyMapPost
import me.meeshy.sdk.translation.TranslationDisplaySettings
import org.junit.After
import org.junit.Before
import org.junit.Test

/** La couche publications de la carte (#21570) — iso `UnifiedMapViewModel` (iOS, #21558). */
@OptIn(ExperimentalCoroutinesApi::class)
class MapPublicationsViewModelTest {
    private val dispatcher = StandardTestDispatcher()
    private val scope = TestScope(dispatcher)

    @Before fun setUp() { Dispatchers.setMain(dispatcher) }

    @After fun tearDown() {
        Dispatchers.resetMain()
        TranslationDisplaySettings.reset()
    }

    private val street = checkNotNull(SharedLocationBounds.of(2.34, 48.845, 2.36, 48.855))
    private val country = checkNotNull(SharedLocationBounds.of(-4.0, 42.0, 8.0, 51.0))

    private fun post(id: String, kind: PublicationKind, lat: Double) =
        NearbyMapPost(MapPublication(id, kind, GeoPoint(lat, 2.35), null, null), post = null)

    private class Calls {
        val density = mutableListOf<NearbyDensityCellSize>()
        val posts = mutableListOf<Double>()
    }

    private fun model(
        calls: Calls = Calls(),
        cells: NetworkResult<List<NearbyDensityCell>> = NetworkResult.Success(emptyList()),
        posts: () -> NetworkResult<List<NearbyMapPost>> = { NetworkResult.Success(emptyList()) },
    ) = MapPublicationsViewModel(
        density = { _, _, _, size -> calls.density += size; cells },
        posts = { _, _, radiusKm -> calls.posts += radiusKm; posts() },
        calmMillis = 300L,
    )

    @Test
    fun `une vue serree demande la densite et les publications du cadre, apres le calme`() = scope.runTest {
        val calls = Calls()
        val vm = model(calls, posts = { NetworkResult.Success(listOf(post("p1", PublicationKind.POST, 48.85))) })

        vm.frameChanged(street)
        advanceTimeBy(299)
        assertThat(calls.posts).isEmpty()
        advanceUntilIdle()

        assertThat(calls.density).containsExactly(NearbyDensityCellSize.NEIGHBORHOOD)
        assertThat(calls.posts).hasSize(1)
        assertThat(vm.state.value.mode).isEqualTo(MapPublicationMode.DENSITY)
        assertThat(vm.state.value.showsDensity).isTrue()
        assertThat(vm.state.value.pins.map { it.id }).containsExactly("p1")
    }

    @Test
    fun `une vue large ne demande aucune publication et retire les epingles`() = scope.runTest {
        val calls = Calls()
        val vm = model(calls, posts = { NetworkResult.Success(listOf(post("p1", PublicationKind.POST, 48.85))) })
        vm.frameChanged(street)
        advanceUntilIdle()

        vm.frameChanged(country)
        advanceUntilIdle()

        assertThat(calls.posts).hasSize(1)
        assertThat(calls.density.last()).isEqualTo(NearbyDensityCellSize.REGION)
        assertThat(vm.state.value.pins).isEmpty()
    }

    @Test
    fun `en liste, les publications se lisent de la plus proche a la plus lointaine, sans epingle`() = scope.runTest {
        val vm = model(posts = {
            NetworkResult.Success(listOf(post("far", PublicationKind.POST, 48.854), post("near", PublicationKind.REEL, 48.8501)))
        })
        vm.frameChanged(street)
        advanceUntilIdle()

        vm.cycleMode()
        vm.cycleMode()

        assertThat(vm.state.value.mode).isEqualTo(MapPublicationMode.LIST)
        assertThat(vm.state.value.pins).isEmpty()
        assertThat(vm.state.value.listed.map { it.publication.id }).containsExactly("near", "far").inOrder()
    }

    @Test
    fun `eteindre un type le retire, et le dernier type allume le reste`() = scope.runTest {
        val vm = model(posts = { NetworkResult.Success(listOf(post("p", PublicationKind.POST, 48.85), post("r", PublicationKind.REEL, 48.85))) })
        vm.frameChanged(street)
        advanceUntilIdle()

        vm.toggle(PublicationKind.POST)
        vm.toggle(PublicationKind.STORY)
        vm.toggle(PublicationKind.REEL)

        assertThat(vm.state.value.enabled).containsExactly(PublicationKind.REEL)
        assertThat(vm.state.value.pins.map { it.id }).containsExactly("r")
    }

    @Test
    fun `un echec garde ce que la carte montrait deja`() = scope.runTest {
        var reply: NetworkResult<List<NearbyMapPost>> = NetworkResult.Success(listOf(post("p1", PublicationKind.POST, 48.85)))
        val vm = model(
            cells = NetworkResult.Success(listOf(NearbyDensityCell(48.85, 2.35, 4, NearbyDensityByType(post = 4)))),
            posts = { reply },
        )
        vm.frameChanged(street)
        advanceUntilIdle()

        reply = NetworkResult.Failure(ApiError("hors ligne"))
        vm.frameChanged(checkNotNull(SharedLocationBounds.of(2.341, 48.846, 2.361, 48.856)))
        advanceUntilIdle()

        assertThat(vm.state.value.pins.map { it.id }).containsExactly("p1")
        assertThat(vm.state.value.cells).hasSize(1)
    }

    private fun greeting() = ApiPost(
        id = "p1",
        content = "Hello",
        originalLanguage = "en",
        translations = mapOf("fr" to ApiPostTranslationEntry(text = "Bonjour")),
    )

    private fun TestScope.previewsOf(served: ApiPost): Map<String, String> {
        val reader = object : LanguageResolver.ContentLanguagePreferences {
            override val systemLanguage: String? = "fr"
            override val regionalLanguage: String? = null
            override val customDestinationLanguage: String? = null
        }
        val vm = MapPublicationsViewModel(
            density = { _, _, _, _ -> NetworkResult.Success(emptyList()) },
            posts = { _, _, _ ->
                NetworkResult.Success(listOf(NearbyMapPost(MapPublication("p1", PublicationKind.POST, GeoPoint(48.85, 2.35), null, null), served)))
            },
            calmMillis = 0L,
            preferences = { reader },
        )
        vm.frameChanged(street)
        advanceUntilIdle()
        return vm.state.value.previews
    }

    @Test
    fun `la ligne d'une publication montre l'original par defaut`() = scope.runTest {
        assertThat(previewsOf(greeting())).containsExactly("p1", "Hello")
    }

    @Test
    fun `la ligne d'une publication se lit dans la langue du lecteur qui a choisi la traduction automatique`() = scope.runTest {
        TranslationDisplaySettings.adoptAccount("translated")

        assertThat(previewsOf(greeting())).containsExactly("p1", "Bonjour")
    }

    @Test
    fun `la liste demande les publications du cadre a toute echelle, des le passage en liste`() = scope.runTest {
        val calls = Calls()
        val vm = model(calls, posts = { NetworkResult.Success(listOf(post("far", PublicationKind.POST, 49.5), post("near", PublicationKind.REEL, 46.6))) })
        vm.frameChanged(country)
        advanceUntilIdle()
        assertThat(calls.posts).isEmpty()

        vm.cycleMode()
        vm.cycleMode()
        advanceUntilIdle()

        assertThat(calls.posts).hasSize(1)
        assertThat(vm.state.value.listed.map { it.publication.id }).containsExactly("near", "far").inOrder()
    }

    @Test
    fun `en mode epingles, une vue large pose une epingle par zone et aucune nappe`() = scope.runTest {
        val vm = model(cells = NetworkResult.Success(listOf(NearbyDensityCell(46.5, 2.5, 0, null), NearbyDensityCell(47.5, 2.5, 7, NearbyDensityByType(reel = 7)))))
        vm.frameChanged(country)
        advanceUntilIdle()

        vm.cycleMode()

        assertThat(vm.state.value.showsDensity).isFalse()
        assertThat(vm.state.value.zonePins.map { it.count }).containsExactly(7, null).inOrder()
    }

    @Test
    fun `toucher une zone sans compte l'ouvre quand meme et liste ses publications`() = scope.runTest {
        val calls = Calls()
        val silent = NearbyDensityCell(48.85, 2.35, 0, null)
        val vm = model(
            calls,
            cells = NetworkResult.Success(listOf(silent)),
            posts = { NetworkResult.Success(listOf(post("in", PublicationKind.POST, 48.852), post("out", PublicationKind.POST, 48.9))) },
        )
        vm.frameChanged(street)
        advanceUntilIdle()

        vm.touchedMap(GeoPoint(48.851, 2.351))
        advanceUntilIdle()

        assertThat(vm.state.value.zone?.cell).isEqualTo(silent)
        assertThat(calls.posts.last()).isLessThan(1.0)
        assertThat(vm.state.value.zoneListed.map { it.publication.id }).containsExactly("in")

        vm.closeZone()
        assertThat(vm.state.value.zone).isNull()
    }

    @Test
    fun `toucher une zone peinte dit qu'elle s'ouvre, toucher a vide ne dit rien (#22645)`() = scope.runTest {
        val vm = model(cells = NetworkResult.Success(listOf(NearbyDensityCell(48.85, 2.35, 4, NearbyDensityByType(post = 4)))))
        vm.frameChanged(street)
        advanceUntilIdle()

        assertThat(vm.touchedMap(GeoPoint(48.851, 2.351))).isTrue()
        vm.closeZone()
        assertThat(vm.touchedMap(GeoPoint(10.0, 10.0))).isFalse()
        assertThat(vm.state.value.zone).isNull()
    }

    @Test
    fun `le mode d'affichage retenu revient a l'ouverture, et la liste lit le cadre a toute echelle (#22645)`() = scope.runTest {
        val calls = Calls()
        val vm = model(calls, posts = { NetworkResult.Success(listOf(post("near", PublicationKind.REEL, 46.6))) })

        vm.restoreMode(MapPublicationMode.LIST)
        vm.frameChanged(country)
        advanceUntilIdle()

        assertThat(vm.state.value.mode).isEqualTo(MapPublicationMode.LIST)
        assertThat(calls.posts).hasSize(1)
        assertThat(vm.state.value.listed.map { it.publication.id }).containsExactly("near")
    }

    private class Memory : UnifiedMapDensityMemory {
        val grids = mutableMapOf<String, MapDensityGrid>()
        var last: MapDensityGrid? = null
        override fun latest(): MapDensityGrid? = last
        override fun grid(key: String): MapDensityGrid? = grids[key]
        override fun keep(key: String, grid: MapDensityGrid) { grids[key] = grid; last = grid }
    }

    @Test
    fun `un echec de la densite le dit, et Reessayer redemande le cadre sans attendre le calme (#22649)`() = scope.runTest {
        val calls = Calls()
        var answer: NetworkResult<List<NearbyDensityCell>> = NetworkResult.Failure(ApiError("coupé"))
        val vm = MapPublicationsViewModel(
            density = { _, _, _, size -> calls.density += size; answer },
            posts = { _, _, _ -> NetworkResult.Success(emptyList()) },
            calmMillis = 300L,
        )
        vm.frameChanged(country)
        advanceUntilIdle()
        assertThat(vm.state.value.failed).isTrue()

        answer = NetworkResult.Success(listOf(NearbyDensityCell(46.5, 2.5, 3, NearbyDensityByType(post = 3))))
        vm.retry()
        runCurrent()

        assertThat(calls.density).hasSize(2)
        assertThat(vm.state.value.failed).isFalse()
        assertThat(vm.state.value.cells).hasSize(1)
    }

    @Test
    fun `hors ligne, rien ne part et la carte le sait (#22649)`() = scope.runTest {
        val calls = Calls()
        val online = MutableStateFlow(false)
        val vm = MapPublicationsViewModel(
            density = { _, _, _, size -> calls.density += size; NetworkResult.Success(emptyList()) },
            posts = { _, _, _ -> NetworkResult.Success(emptyList()) },
            calmMillis = 300L,
            online = online,
        )
        vm.frameChanged(country)
        advanceUntilIdle()

        assertThat(calls.density).isEmpty()
        assertThat(vm.state.value.isOffline).isTrue()

        online.value = true
        advanceUntilIdle()
        assertThat(vm.state.value.isOffline).isFalse()
        assertThat(calls.density).hasSize(1)
    }

    @Test
    fun `un cadre deja connu se peint tout de suite depuis la memoire de session, et la derniere densite a l'ouverture (#22649)`() = scope.runTest {
        val memory = Memory()
        val cell = NearbyDensityCell(46.5, 2.5, 3, NearbyDensityByType(post = 3))
        val first = MapPublicationsViewModel(
            density = { _, _, _, _ -> NetworkResult.Success(listOf(cell)) },
            posts = { _, _, _ -> NetworkResult.Success(emptyList()) },
            calmMillis = 300L,
            memory = memory,
        )
        first.frameChanged(country)
        advanceUntilIdle()

        val reopened = MapPublicationsViewModel(
            density = { _, _, _, _ -> NetworkResult.Failure(ApiError("coupé")) },
            posts = { _, _, _ -> NetworkResult.Success(emptyList()) },
            calmMillis = 300L,
            memory = memory,
        )
        assertThat(reopened.state.value.cells).containsExactly(cell)
        reopened.frameChanged(country)
        assertThat(reopened.state.value.cells).containsExactly(cell)
    }

    @Test
    fun `ouvrir une zone nomme son lieu a la maille de sa cellule, une region ne se nomme pas (#22680)`() = scope.runTest {
        val asked = mutableListOf<Pair<GeoPoint, SharedLocationPrecision>>()
        val vm = MapPublicationsViewModel(
            density = { _, _, _, _ -> NetworkResult.Success(emptyList()) },
            posts = { _, _, _ -> NetworkResult.Success(emptyList()) },
            calmMillis = 300L,
            placeName = { point, precision -> asked += point to precision; "Alfama, Lisbonne" },
        )

        vm.openZone(MapZone(NearbyDensityCell(38.71, -9.13, 4, NearbyDensityByType(post = 4)), NearbyDensityCellSize.NEIGHBORHOOD))
        advanceUntilIdle()
        assertThat(vm.state.value.zonePlace).isEqualTo("Alfama, Lisbonne")
        assertThat(asked).containsExactly(GeoPoint(38.71, -9.13) to SharedLocationPrecision.NEIGHBORHOOD)

        vm.openZone(MapZone(NearbyDensityCell(46.5, 2.5, 3, NearbyDensityByType(post = 3)), NearbyDensityCellSize.REGION))
        advanceUntilIdle()
        assertThat(vm.state.value.zonePlace).isNull()
        assertThat(asked).hasSize(1)
    }

    @Test
    fun `le nom d'une zone refermee ne nomme pas la suivante (#22680)`() = scope.runTest {
        val vm = MapPublicationsViewModel(
            density = { _, _, _, _ -> NetworkResult.Success(emptyList()) },
            posts = { _, _, _ -> NetworkResult.Success(emptyList()) },
            calmMillis = 300L,
            placeName = { _, _ -> kotlinx.coroutines.delay(1_000); "Alfama, Lisbonne" },
        )

        vm.openZone(MapZone(NearbyDensityCell(38.71, -9.13, 4, NearbyDensityByType(post = 4)), NearbyDensityCellSize.NEIGHBORHOOD))
        runCurrent()
        vm.closeZone()
        advanceUntilIdle()

        assertThat(vm.state.value.zone).isNull()
        assertThat(vm.state.value.zonePlace).isNull()
    }

    @Test
    fun `choisir la liste au clavier demande les publications du cadre, comme le bouton (#22683)`() = scope.runTest {
        val calls = Calls()
        val vm = model(calls)
        vm.frameChanged(country)
        advanceUntilIdle()
        assertThat(calls.posts).isEmpty()

        vm.chooseMode(MapPublicationMode.LIST)
        advanceUntilIdle()

        assertThat(vm.state.value.mode).isEqualTo(MapPublicationMode.LIST)
        assertThat(calls.posts).hasSize(1)
    }
}
