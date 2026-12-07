package me.meeshy.sdk.relation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLevelRaisedEvent
import me.meeshy.sdk.model.relation.RelationLink
import org.junit.Test

/** L'annuaire des cercles remis aux avatars (#20178) : cache d'abord, puis serveur, puis le direct ; par compte. */
class AvatarCircleDirectoryTest {

    private class Harness(scope: TestScope) {
        val viewer = MutableStateFlow<String?>(null)
        val raised = MutableSharedFlow<RelationLevelRaisedEvent>(extraBufferCapacity = 8)
        var cached: List<RelationLink>? = null
        var fresh: suspend () -> List<RelationLink>? = { null }
        var cachedReads = 0
        val directory = AvatarCircleDirectory(
            AvatarCircleSources(
                viewer = viewer,
                cached = { cachedReads += 1; cached },
                fresh = { fresh() },
                raised = raised,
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
