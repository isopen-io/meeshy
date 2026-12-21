package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.model.relation.CirclePerson
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLink
import me.meeshy.sdk.model.relation.SharedLocationPointReplacement
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.SharedLocationRoster
import me.meeshy.sdk.model.relation.SharedLocationShareDuration
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.relation.SharedLocationShareProblem
import me.meeshy.sdk.relation.SharedLocationSharing
import org.junit.After
import org.junit.Before
import org.junit.Test

/** Ma position sur la carte : qui me voit, et la feuille qui la partage à plusieurs (#21572, #21573). */
@OptIn(ExperimentalCoroutinesApi::class)
class OwnLocationSharingViewModelTest {
    private val dispatcher = StandardTestDispatcher()
    private val scope = TestScope(dispatcher)
    private val now = 1_800_000_000_000L
    private val ada = "a".repeat(24)
    private val bob = "b".repeat(24)
    private val cyd = "c".repeat(24)

    @Before fun setUp() { Dispatchers.setMain(dispatcher) }

    @After fun tearDown() { Dispatchers.resetMain() }

    private class FakeSharing(initial: SharedLocationRoster = SharedLocationRoster.EMPTY) : SharedLocationSharing {
        val state = MutableStateFlow(initial)
        override val roster: StateFlow<SharedLocationRoster> = state
        override val isBusy: StateFlow<Boolean> = MutableStateFlow(false)
        val shared = mutableListOf<Triple<String, SharedLocationPrecision, SharedLocationPointReplacement?>>()
        val stopped = mutableListOf<String>()
        var answers = ArrayDeque<SharedLocationShareProblem?>()
        var restored = 0

        override fun restore() { restored++ }

        override suspend fun share(
            userId: String,
            precision: SharedLocationPrecision,
            duration: SharedLocationShareDuration,
            replacing: SharedLocationPointReplacement?,
        ): SharedLocationShareProblem? {
            shared += Triple(userId, precision, replacing)
            return answers.removeFirstOrNull()
        }

        override suspend fun stopSharing(userId: String): SharedLocationShareProblem? {
            stopped += userId
            return null
        }
    }

    private fun link(id: String, level: RelationLevel) = RelationLink(userId = id, effectiveLevel = level, grantedByMe = level)

    private fun recentsStore(stored: MutableMap<String, String> = mutableMapOf()) =
        OwnLocationRecentsStore(read = { stored[it] }, write = { key, value -> stored[key] = value })

    private fun model(
        sharing: FakeSharing,
        circles: FakeCirclesGateway,
        recents: OwnLocationRecentsStore = recentsStore(),
    ) = OwnLocationSharingViewModel(sharing, circles, recents, clock = { now })

    @Test
    fun `un partage parti retient son destinataire, le plus recent d'abord, et un partage refuse ne retient personne`() = scope.runTest {
        val stored = mutableMapOf<String, String>()
        val sharing = FakeSharing().apply {
            answers = ArrayDeque(listOf(null, null, SharedLocationShareProblem.LocationDenied))
        }
        val vm = model(sharing, FakeCirclesGateway(), recentsStore(stored))

        vm.share(setOf(ada, bob, cyd), SharedLocationPrecision.CITY, SharedLocationShareDuration.ONE_HOUR)
        advanceUntilIdle()

        assertThat(vm.state.value.recents).containsExactly(bob, ada).inOrder()
        assertThat(recentsStore(stored).ids).containsExactly(bob, ada).inOrder()
    }

    @Test
    fun `les recents gardes reviennent a l'ouverture suivante`() = scope.runTest {
        val stored = mutableMapOf(OwnLocationRecentsStore.KEY to "$cyd,$ada")

        val vm = model(FakeSharing(), FakeCirclesGateway(), recentsStore(stored))
        advanceUntilIdle()

        assertThat(vm.state.value.recents).containsExactly(cyd, ada).inOrder()
    }

    @Test
    fun `qui me voit est nomme par l'annuaire, jamais Quelqu'un pour une personne connue`() = scope.runTest {
        val roster = SharedLocationRoster.EMPTY.adding(ada, SharedLocationPrecision.EXACT, SharedLocationShareDuration.ONE_HOUR, now)
        val links = listOf(link(ada, RelationLevel.CLOSE))
        val circles = FakeCirclesGateway(
            cached = links,
            served = NetworkResult.Success(links),
            known = mapOf(ada to CirclePerson(ada, "Ada")),
        )
        val vm = model(FakeSharing(roster), circles)

        vm.appeared()
        advanceUntilIdle()

        val viewer = vm.state.value.viewers.single()
        assertThat(viewer.name).isEqualTo("Ada")
        assertThat(viewer.circle).isEqualTo(RelationLevel.CLOSE)
        assertThat(viewer.precision).isEqualTo(SharedLocationPrecision.EXACT)
    }

    @Test
    fun `sans destinataire, la feuille propose mes cercles d'Ami au Sang`() = scope.runTest {
        val links = listOf(link(ada, RelationLevel.FRIEND), link(bob, RelationLevel.BLOOD), link(cyd, RelationLevel.ACQUAINTANCE))
        val circles = FakeCirclesGateway(
            cached = null,
            served = NetworkResult.Success(links),
            known = mapOf(ada to CirclePerson(ada, "Ada"), bob to CirclePerson(bob, "Bob"), cyd to CirclePerson(cyd, "Cyd")),
        )
        val vm = model(FakeSharing(), circles)

        vm.appeared()
        advanceUntilIdle()

        assertThat(vm.state.value.candidates(someone = "?").map { it.userId }).containsExactly(bob, ada).inOrder()
    }

    @Test
    fun `partager a plusieurs envoie la meme precision et la meme duree a chacun`() = scope.runTest {
        val sharing = FakeSharing()
        val vm = model(sharing, FakeCirclesGateway())

        vm.share(setOf(ada, bob), SharedLocationPrecision.NEIGHBORHOOD, SharedLocationShareDuration.EIGHT_HOURS)
        advanceUntilIdle()

        assertThat(sharing.shared.map { it.first }).containsExactly(ada, bob)
        assertThat(sharing.shared.map { it.second }.toSet()).containsExactly(SharedLocationPrecision.NEIGHBORHOOD)
    }

    @Test
    fun `devant un point choisi, rien d'autre ne part avant la reponse, puis le partage se rejoue avec la question`() = scope.runTest {
        val asked = SharedLocationPointReplacement("2026-01-01T00:00:00Z", setOf(ada))
        val sharing = FakeSharing().apply { answers = ArrayDeque(listOf(SharedLocationShareProblem.ReplacesChosenPoint(asked))) }
        val vm = model(sharing, FakeCirclesGateway())

        vm.share(setOf(ada, bob), SharedLocationPrecision.CITY, SharedLocationShareDuration.ONE_HOUR)
        advanceUntilIdle()
        assertThat(sharing.shared.map { it.first }).containsExactly(ada)
        assertThat(vm.state.value.replacing).isNotNull()

        vm.confirmReplacingPoint()
        advanceUntilIdle()

        assertThat(sharing.shared.drop(1).map { it.first to it.third }).containsExactly(ada to asked, bob to asked)
        assertThat(vm.state.value.replacing).isNull()
    }

    @Test
    fun `un refus se dit une fois puis se consomme`() = scope.runTest {
        val sharing = FakeSharing().apply { answers = ArrayDeque(listOf(SharedLocationShareProblem.LocationDenied)) }
        val vm = model(sharing, FakeCirclesGateway())

        vm.share(setOf(ada), SharedLocationPrecision.CITY, SharedLocationShareDuration.ONE_HOUR)
        advanceUntilIdle()
        assertThat(vm.state.value.problem).isEqualTo(SharedLocationShareProblem.LocationDenied)

        vm.consumeProblem()
        advanceUntilIdle()
        assertThat(vm.state.value.problem).isNull()
    }

    @Test
    fun `arreter pour une personne ne touche que la sienne`() = scope.runTest {
        val sharing = FakeSharing()
        val vm = model(sharing, FakeCirclesGateway())

        vm.stop(ada)
        advanceUntilIdle()

        assertThat(sharing.stopped).containsExactly(ada)
    }
}
