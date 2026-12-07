package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.model.relation.CirclePerson
import me.meeshy.sdk.model.relation.SharedLocationBounds
import me.meeshy.sdk.model.relation.SharedLocationAskFeedback
import me.meeshy.sdk.model.relation.SharedLocationCircle
import me.meeshy.sdk.model.relation.SharedLocationEndings
import me.meeshy.sdk.model.relation.SharedLocationEntry
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.SharedLocationRequestKind
import me.meeshy.sdk.model.relation.SharedLocationRequestOutcome
import me.meeshy.sdk.relation.SharedLocationsGateway
import org.junit.After
import org.junit.Before
import org.junit.Test

/** La carte des positions qu'on me partage dans « Mes cercles » (#16985) — iso `SharedLocationsMapViewModelTests.swift`. */
@OptIn(ExperimentalCoroutinesApi::class)
class SharedLocationsMapViewModelTest {
    private val dispatcher = StandardTestDispatcher()
    private val scope = TestScope(dispatcher)

    @Before fun setUp() { Dispatchers.setMain(dispatcher) }

    @After fun tearDown() { Dispatchers.resetMain() }

    private class FakeLive(
        initial: Map<String, SharedLocationEntry> = emptyMap(),
        ended: SharedLocationEndings = SharedLocationEndings(),
    ) : SharedLocationsGateway {
        val state = MutableStateFlow(initial)
        val journal = MutableStateFlow(ended)
        val catchUps = mutableListOf<SharedLocationBounds?>()
        var serves = true
        override val byUser: StateFlow<Map<String, SharedLocationEntry>> = state
        override val endings: StateFlow<SharedLocationEndings> = journal
        override suspend fun catchUp(bounds: SharedLocationBounds?): Boolean {
            catchUps += bounds
            return serves
        }
    }

    private fun entry(precision: SharedLocationPrecision = SharedLocationPrecision.CITY, radius: Double = 12_000.0) =
        SharedLocationEntry(48.85, 2.35, precision, radius, SharedLocationCircle.FRIEND, 1L, 2L)

    private val paris = checkNotNull(SharedLocationBounds.of(2.0, 48.5, 2.6, 49.0))
    private val lyon = checkNotNull(SharedLocationBounds.of(4.7, 45.6, 5.0, 45.9))

    @Test
    fun `le magasin se peint des l'ouverture, puis l'epingle prend le nom de l'annuaire`() = scope.runTest {
        val live = FakeLive(mapOf("u2" to entry()))
        val asked = mutableListOf<List<String>>()
        val vm = SharedLocationsMapViewModel(live, { ids -> asked += ids; mapOf("u2" to CirclePerson("u2", "Awa Diop")) }, 300L)

        assertThat(vm.pins.value.single().name).isNull()
        advanceUntilIdle()

        assertThat(asked).containsExactly(listOf("u2"))
        assertThat(vm.pins.value.single().name).isEqualTo("Awa Diop")
        assertThat(vm.pins.value.single().initials).isEqualTo("AD")
    }

    @Test
    fun `la fiche d'une personne absente du magasin demande un rattrapage, une personne tenue n'en demande pas`() = scope.runTest {
        val live = FakeLive(mapOf("u2" to entry()))
        val vm = SharedLocationsMapViewModel(live, { emptyMap() }, 300L)

        vm.ensure("u2")
        advanceUntilIdle()
        assertThat(live.catchUps).isEmpty()

        vm.ensure("u9")
        advanceUntilIdle()
        assertThat(live.catchUps).containsExactly(null)
    }

    @Test
    fun `la mise a jour servie d'une personne se lit sans reseau, inconnue elle reste absente`() = scope.runTest {
        val live = FakeLive(mapOf("u2" to entry()))
        val vm = SharedLocationsMapViewModel(live, { emptyMap() }, 300L)
        advanceUntilIdle()

        assertThat(vm.updatedAt.value["u2"]).isEqualTo(1L)
        assertThat(vm.updatedAt.value["u9"]).isNull()
    }

    @Test
    fun `une personne immobile reservie reste en direct - la fraicheur suit le magasin sans que l'epingle change`() = scope.runTest {
        val live = FakeLive(mapOf("u2" to entry()))
        val vm = SharedLocationsMapViewModel(live, { emptyMap() }, 300L)
        advanceUntilIdle()
        val pinsBefore = vm.pins.value
        val seen = mutableListOf<Long?>()
        val watching = backgroundScope.launch { vm.updatedAt.collect { seen += it["u2"] } }
        runCurrent()

        live.state.value = mapOf("u2" to entry().copy(updatedAtMillis = 90_000L))
        runCurrent()

        assertThat(vm.pins.value).isEqualTo(pinsBefore)
        assertThat(seen).containsExactly(1L, 90_000L).inOrder()
        watching.cancel()
    }

    @Test
    fun `une montee de precision servie affine l'epingle sans recharger, une fin la retire`() = scope.runTest {
        val live = FakeLive(mapOf("u2" to entry()))
        val vm = SharedLocationsMapViewModel(live, { emptyMap() }, 300L)
        advanceUntilIdle()

        live.state.value = mapOf("u2" to entry(SharedLocationPrecision.EXACT, 15.0))
        runCurrent()
        assertThat(vm.pins.value.single().precision).isEqualTo(SharedLocationPrecision.EXACT)
        assertThat(vm.pins.value.single().radiusMeters).isEqualTo(15.0)

        live.state.value = emptyMap()
        runCurrent()
        assertThat(vm.pins.value).isEmpty()
        assertThat(live.catchUps).isEmpty()
    }

    @Test
    fun `l'apparition rattrape le monde, un glisser ne rattrape que la derniere emprise apres le calme`() = scope.runTest {
        val live = FakeLive()
        val vm = SharedLocationsMapViewModel(live, { emptyMap() }, 300L)

        vm.appeared()
        runCurrent()
        vm.regionChanged(paris)
        advanceTimeBy(200)
        vm.regionChanged(lyon)
        advanceTimeBy(299)
        runCurrent()
        assertThat(live.catchUps).containsExactly(null)

        advanceTimeBy(2)
        runCurrent()
        assertThat(live.catchUps).containsExactly(null, lyon).inOrder()
    }

    @Test
    fun `un partage qui finit reste au rail, estompe, jusqu'a ce qu'il revienne (#22646)`() = scope.runTest {
        val live = FakeLive(mapOf("u2" to entry()))
        val vm = SharedLocationsMapViewModel(live, { mapOf("u2" to CirclePerson("u2", "Awa Diop")) }, 300L)
        advanceUntilIdle()

        live.state.value = emptyMap()
        live.journal.value = SharedLocationEndings(endedAtMillis = mapOf("u2" to 1_000L))
        advanceUntilIdle()
        assertThat(vm.ended.value.map { it.userId }).containsExactly("u2")
        assertThat(vm.ended.value.single().name).isEqualTo("Awa Diop")

        live.state.value = mapOf("u2" to entry())
        live.journal.value = SharedLocationEndings()
        advanceUntilIdle()
        assertThat(vm.ended.value).isEmpty()
    }

    @Test
    fun `un partage fini carte fermee est au rail a l'ouverture, nomme par l'annuaire (#22679)`() = scope.runTest {
        val asked = mutableListOf<List<String>>()
        val live = FakeLive(ended = SharedLocationEndings(endedAtMillis = mapOf("u2" to 1_000L)))
        val vm = SharedLocationsMapViewModel(live, { ids -> asked += ids; mapOf("u2" to CirclePerson("u2", "Awa Diop")) }, 300L)
        advanceUntilIdle()

        assertThat(vm.ended.value.map { it.userId }).containsExactly("u2")
        assertThat(vm.ended.value.single().name).isEqualTo("Awa Diop")
        assertThat(asked).containsExactly(listOf("u2"))
    }

    @Test
    fun `redemander un partage fini part en reask, une fois, et la personne se dit demandee (#22646)`() = scope.runTest {
        val asks = mutableListOf<Pair<String, SharedLocationRequestKind>>()
        val vm = SharedLocationsMapViewModel(
            FakeLive(),
            { emptyMap() },
            300L,
            ask = { id, kind -> asks += id to kind; SharedLocationRequestOutcome.SENT },
        )

        vm.reask("u2")
        vm.reask("u2")
        advanceUntilIdle()

        assertThat(asks).containsExactly("u2" to SharedLocationRequestKind.REASK)
        assertThat(vm.asked.value).containsExactly("u2")
    }

    @Test
    fun `une demande refusee ne marque personne, on peut redemander (#22646)`() = scope.runTest {
        val vm = SharedLocationsMapViewModel(FakeLive(), { emptyMap() }, 300L, ask = { _, _ -> SharedLocationRequestOutcome.FAILED })

        vm.reask("u2")
        advanceUntilIdle()

        assertThat(vm.asked.value).isEmpty()
    }

    @Test
    fun `une demande qui n'est pas partie se dit dans la carte, puis s'efface (#22679)`() = scope.runTest {
        val vm = SharedLocationsMapViewModel(FakeLive(), { emptyMap() }, 300L, ask = { _, _ -> SharedLocationRequestOutcome.FAILED })

        vm.reask("u2")
        advanceUntilIdle()
        assertThat(vm.askNotice.value).isEqualTo(SharedLocationAskFeedback.FAILED)

        vm.consumeAskNotice()
        assertThat(vm.askNotice.value).isNull()
    }

    @Test
    fun `hors ligne, Redemander ne part pas et le dit (#22679)`() = scope.runTest {
        val asks = mutableListOf<String>()
        val vm = SharedLocationsMapViewModel(
            FakeLive(),
            { emptyMap() },
            300L,
            ask = { id, _ -> asks += id; SharedLocationRequestOutcome.SENT },
            online = MutableStateFlow(false),
        )

        vm.reask("u2")
        advanceUntilIdle()

        assertThat(asks).isEmpty()
        assertThat(vm.asked.value).isEmpty()
        assertThat(vm.askNotice.value).isEqualTo(SharedLocationAskFeedback.OFFLINE)
    }

    @Test
    fun `une personne qui ferme la demande perd Redemander, sans raison dite (#22679)`() = scope.runTest {
        val vm = SharedLocationsMapViewModel(FakeLive(), { emptyMap() }, 300L, ask = { _, _ -> SharedLocationRequestOutcome.CLOSED })

        vm.reask("u2")
        advanceUntilIdle()

        assertThat(vm.askNotice.value).isNull()
        assertThat(vm.reaskable("u2")).isFalse()
        assertThat(vm.reaskable("u3")).isTrue()
    }

    @Test
    fun `un rattrapage du monde en panne dit l'echec des Personnes, Reessayer le relance et l'eteint (#22678)`() = scope.runTest {
        val live = FakeLive().apply { serves = false }
        val vm = SharedLocationsMapViewModel(live, { emptyMap() }, 300L)

        vm.appeared()
        advanceUntilIdle()
        assertThat(vm.peopleFailed.value).isTrue()

        live.serves = true
        vm.retryPeople()
        advanceUntilIdle()

        assertThat(live.catchUps).containsExactly(null, null).inOrder()
        assertThat(vm.peopleFailed.value).isFalse()
    }

    @Test
    fun `un rattrapage d'emprise en panne ne dit rien, seul le monde fait foi (#22678)`() = scope.runTest {
        val live = FakeLive().apply { serves = false }
        val vm = SharedLocationsMapViewModel(live, { emptyMap() }, 300L)

        vm.regionChanged(paris)
        advanceUntilIdle()

        assertThat(live.catchUps).containsExactly(paris)
        assertThat(vm.peopleFailed.value).isFalse()
    }

    @Test
    fun `hors ligne, l'ouverture ne rattrape rien et ne dit aucun echec, puis le reseau revenu rattrape le monde (#22678)`() = scope.runTest {
        val live = FakeLive()
        val online = MutableStateFlow(false)
        val vm = SharedLocationsMapViewModel(live, { emptyMap() }, 300L, online = online)

        vm.appeared()
        advanceUntilIdle()
        assertThat(live.catchUps).isEmpty()
        assertThat(vm.peopleFailed.value).isFalse()

        online.value = true
        advanceUntilIdle()

        assertThat(live.catchUps).containsExactly(null)
        assertThat(vm.peopleFailed.value).isFalse()
    }

    @Test
    fun `un monde deja rattrape ne se redemande pas au retour du reseau (#22678)`() = scope.runTest {
        val live = FakeLive()
        val online = MutableStateFlow(true)
        val vm = SharedLocationsMapViewModel(live, { emptyMap() }, 300L, online = online)
        vm.appeared()
        advanceUntilIdle()

        online.value = false
        advanceUntilIdle()
        online.value = true
        advanceUntilIdle()

        assertThat(live.catchUps).containsExactly(null)
    }

    @Test
    fun `demander a prolonger part en extend, et ne fait qu'une demande par personne avec Redemander (#22569)`() = scope.runTest {
        val asks = mutableListOf<Pair<String, SharedLocationRequestKind>>()
        val vm = SharedLocationsMapViewModel(
            FakeLive(),
            { emptyMap() },
            300L,
            ask = { id, kind -> asks += id to kind; SharedLocationRequestOutcome.SENT },
        )

        vm.extend("u2")
        vm.reask("u2")
        advanceUntilIdle()

        assertThat(asks).containsExactly("u2" to SharedLocationRequestKind.EXTEND)
        assertThat(vm.asked.value).containsExactly("u2")
    }
}
