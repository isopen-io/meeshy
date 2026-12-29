package me.meeshy.sdk.relation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLevelLoweredEvent
import me.meeshy.sdk.model.relation.RelationLevelRaisedEvent
import me.meeshy.sdk.model.relation.RelationLink
import org.junit.Test

/** L'annuaire des cercles remis aux avatars (#20178) : cache d'abord, puis serveur, puis le direct ; par compte. */
class AvatarCircleDirectoryTest {

    private class Harness(scope: TestScope) {
        val viewer = MutableStateFlow<String?>(null)
        val raised = MutableSharedFlow<RelationLevelRaisedEvent>(extraBufferCapacity = 8)
        val lowered = MutableSharedFlow<RelationLevelLoweredEvent>(extraBufferCapacity = 8)
        var cached: List<RelationLink>? = null
        var fresh: suspend () -> List<RelationLink>? = { null }
        var cachedReads = 0
        var invalidations = 0
        val directory = AvatarCircleDirectory(
            AvatarCircleSources(
                viewer = viewer,
                cached = { cachedReads += 1; cached },
                fresh = { fresh() },
                raised = raised,
                lowered = lowered,
                linksChanged = { invalidations += 1 },
            ),
            StandardTestDispatcher(scope.testScheduler),
        )
    }

    private fun link(userId: String, level: RelationLevel) =
        RelationLink(userId = userId, effectiveLevel = level, grantedByMe = level)

    @Test
    fun `le cache se peint avant la reponse du serveur, qui le remplace`() = runTest {
        val h = Harness(this)
        val gate = CompletableDeferred<List<RelationLink>?>()
        h.cached = listOf(link("a", RelationLevel.FRIEND))
        h.fresh = { gate.await() }
        h.viewer.value = "me"
        testScheduler.runCurrent()
        assertThat(h.directory.levels.value.level("a")).isEqualTo(RelationLevel.FRIEND)

        gate.complete(listOf(link("a", RelationLevel.CLOSE), link("b", RelationLevel.BLOOD)))
        testScheduler.runCurrent()
        assertThat(h.directory.levels.value.level("a")).isEqualTo(RelationLevel.CLOSE)
        assertThat(h.directory.levels.value.level("b")).isEqualTo(RelationLevel.BLOOD)
    }

    @Test
    fun `une panne du serveur garde le cache`() = runTest {
        val h = Harness(this)
        h.cached = listOf(link("a", RelationLevel.FRIEND))
        h.fresh = { error("hors ligne") }
        h.viewer.value = "me"
        testScheduler.runCurrent()
        assertThat(h.directory.levels.value.level("a")).isEqualTo(RelationLevel.FRIEND)
    }

    @Test
    fun `une elevation recue en direct se pose sur l'avatar`() = runTest {
        val h = Harness(this)
        h.cached = listOf(link("a", RelationLevel.FRIEND))
        h.viewer.value = "me"
        testScheduler.runCurrent()
        h.raised.emit(RelationLevelRaisedEvent(userId = "a", level = "CLOSE"))
        testScheduler.runCurrent()
        assertThat(h.directory.levels.value.level("a")).isEqualTo(RelationLevel.CLOSE)
    }

    @Test
    fun `une baisse faite sur un autre de mes appareils se voit tout de suite et perime la lecture partagee`() = runTest {
        val h = Harness(this)
        h.cached = listOf(link("a", RelationLevel.BLOOD), link("b", RelationLevel.FRIEND))
        h.viewer.value = "me"
        testScheduler.runCurrent()

        h.lowered.emit(RelationLevelLoweredEvent(userId = "a", effectiveLevel = "CLOSE"))
        h.lowered.emit(RelationLevelLoweredEvent(userId = "b", effectiveLevel = "PUBLIC"))
        testScheduler.runCurrent()

        assertThat(h.directory.levels.value.byUser).containsExactly("a", RelationLevel.CLOSE)
        assertThat(h.invalidations).isEqualTo(2)
    }

    @Test
    fun `une elevation perime la lecture partagee et s'annonce avec le niveau quitte`() = runTest {
        val h = Harness(this)
        h.cached = listOf(link("a", RelationLevel.FRIEND))
        h.viewer.value = "me"
        testScheduler.runCurrent()
        val raises = mutableListOf<CircleRaise>()
        backgroundScope.launch { h.directory.raises.collect { raises += it } }
        testScheduler.runCurrent()

        h.raised.emit(RelationLevelRaisedEvent(userId = "a", level = "CLOSE"))
        h.raised.emit(RelationLevelRaisedEvent(userId = "inconnu", level = "FRIEND"))
        h.raised.emit(RelationLevelRaisedEvent(userId = "me", level = "BLOOD"))
        testScheduler.runCurrent()

        assertThat(raises).containsExactly(
            CircleRaise("a", RelationLevel.FRIEND, RelationLevel.CLOSE),
            CircleRaise("inconnu", RelationLevel.PUBLIC, RelationLevel.FRIEND),
        ).inOrder()
        assertThat(h.invalidations).isEqualTo(2)
    }

    @Test
    fun `une relecture repeint la table et rend les niveaux tenus`() = runTest {
        val h = Harness(this)
        h.viewer.value = "me"
        testScheduler.runCurrent()
        h.fresh = { listOf(link("a", RelationLevel.CLOSE), link("me", RelationLevel.BLOOD)) }

        assertThat(h.directory.revalidate()).containsExactly(RelationLevel.CLOSE)
        assertThat(h.directory.levels.value.level("a")).isEqualTo(RelationLevel.CLOSE)
    }

    @Test
    fun `des liens illisibles ne se lisent pas comme une absence de lien`() = runTest {
        val h = Harness(this)
        h.cached = listOf(link("a", RelationLevel.FRIEND))
        h.viewer.value = "me"
        testScheduler.runCurrent()

        assertThat(h.directory.revalidate()).isNull()
        h.fresh = { emptyList() }
        assertThat(h.directory.revalidate()).isEmpty()
    }

    @Test
    fun `un autre compte repart de zero, et une deconnexion vide tout`() = runTest {
        val h = Harness(this)
        h.cached = listOf(link("a", RelationLevel.FRIEND))
        h.viewer.value = "me"
        testScheduler.runCurrent()

        h.cached = null
        h.viewer.value = "other"
        testScheduler.runCurrent()
        assertThat(h.directory.levels.value.byUser).isEmpty()

        h.cached = listOf(link("c", RelationLevel.CLOSE))
        h.viewer.value = null
        testScheduler.runCurrent()
        assertThat(h.directory.levels.value.byUser).isEmpty()
    }

    @Test
    fun `sans compte connecte, rien n'est lu`() = runTest {
        val h = Harness(this)
        testScheduler.runCurrent()
        assertThat(h.cachedReads).isEqualTo(0)
        assertThat(h.directory.levels.value.byUser).isEmpty()
    }

    @Test
    fun `clear vide la table`() = runTest {
        val h = Harness(this)
        h.cached = listOf(link("a", RelationLevel.FRIEND))
        h.viewer.value = "me"
        testScheduler.runCurrent()
        h.directory.clear()
        assertThat(h.directory.levels.value.byUser).isEmpty()
    }
}
