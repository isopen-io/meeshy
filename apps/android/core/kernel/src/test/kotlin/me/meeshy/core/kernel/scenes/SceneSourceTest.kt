package me.meeshy.core.kernel.scenes

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.service.KernelServiceError
import org.junit.Test

/**
 * La source « Scènes » (miroir de `SceneSourceModel` d'iOS, #22448, #23181) : le cache d'abord, la relecture ensuite,
 * une réponse ne s'écrit que pour ce qui est encore montré, et la liste d'un compte n'est jamais servie à un autre.
 */
class SceneSourceTest {

    private class FakeScenes : KernelSceneMediaProviding {
        val calls = mutableListOf<Triple<SceneKind, String?, String?>>()
        val pages = mutableMapOf<Pair<SceneKind, String?>, ScenePage>()
        val failures = mutableMapOf<SceneKind, Exception>()
        var gate: CompletableDeferred<Unit>? = null

        override suspend fun sceneMedia(kind: SceneKind, cursor: String?, query: String?): ScenePage {
            calls += Triple(kind, cursor, query)
            gate?.await()
            failures[kind]?.let { throw it }
            return pages[kind to cursor] ?: ScenePage(emptyList(), null)
        }
    }

    private class Clock(var now: Long = 10_000L)

    private fun source(scenes: FakeScenes, cache: SceneMediaCache = SceneMediaCache(), owner: () -> String? = { "me" }, clock: Clock = Clock()) =
        SceneSource(scenes, cache, owner, now = { clock.now })

    private val story1 = scene("s1", "2026-12-10T10:00:00.000Z")
    private val story2 = scene("s2", "2026-12-01T10:00:00.000Z")
    private val reel1 = scene("r1", "2026-12-05T10:00:00.000Z")

    @Test
    fun `sans cache la source s'ouvre en chargement, jamais vide, puis sert la passerelle`() = runTest {
        val scenes = FakeScenes().apply { pages[SceneKind.STORY to null] = ScenePage(listOf(story1), null) }
        val source = source(scenes)

        assertThat(source.state.value.phase).isEqualTo(ScenePhase.Loading)
        source.show(listOf(SceneKind.STORY))

        assertThat(source.state.value.phase).isEqualTo(ScenePhase.Loaded(listOf(story1)))
        assertThat(source.state.value.hasMore).isFalse()
    }

    @Test
    fun `plusieurs genres se lisent ensemble, dans leur ordre`() = runTest {
        val scenes = FakeScenes().apply {
            pages[SceneKind.STORY to null] = ScenePage(listOf(story1), null)
            pages[SceneKind.REEL to null] = ScenePage(listOf(reel1), null)
        }
        val source = source(scenes)

        source.show(listOf(SceneKind.STORY, SceneKind.REEL))

        assertThat(source.state.value.phase.items.map { it.id }).containsExactly("s1", "r1").inOrder()
    }

    @Test
    fun `revenir sur une puce sert le cache sans squelette, et une relecture recente ne repart pas`() = runTest {
        val scenes = FakeScenes().apply { pages[SceneKind.STORY to null] = ScenePage(listOf(story1), null) }
        val cache = SceneMediaCache()
        val clock = Clock()
        source(scenes, cache, clock = clock).show(listOf(SceneKind.STORY))

        val reopened = source(scenes, cache, clock = clock)
        reopened.show(listOf(SceneKind.STORY))

        assertThat(reopened.state.value.phase).isEqualTo(ScenePhase.Loaded(listOf(story1)))
        assertThat(scenes.calls).hasSize(1)
    }

    @Test
    fun `une lecture plus vieille que la fenetre de fraicheur se relit derriere le cache`() = runTest {
        val scenes = FakeScenes().apply { pages[SceneKind.STORY to null] = ScenePage(listOf(story1), null) }
        val cache = SceneMediaCache()
        val clock = Clock()
        source(scenes, cache, clock = clock).show(listOf(SceneKind.STORY))
        clock.now += SceneFreshness.WINDOW_MS
        scenes.pages[SceneKind.STORY to null] = ScenePage(listOf(scene("s0", "2026-12-12T10:00:00.000Z"), story1), null)
        scenes.gate = CompletableDeferred()

        val reopened = source(scenes, cache, clock = clock)
        val showing = launch { reopened.show(listOf(SceneKind.STORY)) }
        testScheduler.runCurrent()
        assertThat(reopened.state.value.phase).isEqualTo(ScenePhase.Loaded(listOf(story1)))
        scenes.gate!!.complete(Unit)
        showing.join()

        assertThat(reopened.state.value.phase.items.map { it.id }).containsExactly("s0", "s1").inOrder()
    }

    @Test
    fun `la liste d'un compte n'est jamais servie a un autre, et sans compte rien ne se garde`() = runTest {
        val scenes = FakeScenes().apply { pages[SceneKind.STORY to null] = ScenePage(listOf(story1), null) }
        val cache = SceneMediaCache()
        source(scenes, cache, owner = { "alice" }).show(listOf(SceneKind.STORY))
        scenes.gate = CompletableDeferred()

        val bob = source(scenes, cache, owner = { "bob" })
        val showing = launch { bob.show(listOf(SceneKind.STORY)) }
        testScheduler.runCurrent()
        assertThat(bob.state.value.phase).isEqualTo(ScenePhase.Loading)
        scenes.gate!!.complete(Unit)
        showing.join()

        assertThat(cache.items(listOf(SceneKind.STORY), owner = null)).isNull()
        source(scenes, cache, owner = { null }).show(listOf(SceneKind.REEL))
        assertThat(cache.items(listOf(SceneKind.REEL), owner = null)).isNull()
    }

    @Test
    fun `un echec ne retire jamais ce qui est deja servi, et sur un ecran vide il dit le hors-ligne`() = runTest {
        val scenes = FakeScenes().apply { pages[SceneKind.STORY to null] = ScenePage(listOf(story1), null) }
        val source = source(scenes)
        source.show(listOf(SceneKind.STORY))
        scenes.failures[SceneKind.STORY] = IOException("réseau")

        source.reload()
        assertThat(source.state.value.phase).isEqualTo(ScenePhase.Loaded(listOf(story1)))

        val empty = source(FakeScenes().apply { failures[SceneKind.REEL] = IOException("réseau") })
        empty.show(listOf(SceneKind.REEL))
        assertThat(empty.state.value.phase).isEqualTo(ScenePhase.Failed(isOffline = true))

        val unavailable = source(FakeScenes().apply { failures[SceneKind.REEL] = KernelServiceError.Unavailable })
        unavailable.show(listOf(SceneKind.REEL))
        assertThat(unavailable.state.value.phase).isEqualTo(ScenePhase.Failed(isOffline = false))
    }

    @Test
    fun `un serveur sans la route n'est pas une panne, il se retient, et une reponse le fait oublier`() = runTest {
        val memory = InMemorySceneLibraryMemory()
        val scenes = FakeScenes().apply { SceneKind.entries.forEach { failures[it] = SceneLibraryAbsent } }
        fun source() = SceneSource(scenes, SceneMediaCache(), owner = { "me" }, memory = memory)
        val source = source()
        assertThat(source.state.value.isServed).isTrue()

        source.show(SceneKind.entries)

        assertThat(source.state.value.isServed).isFalse()
        assertThat(source.state.value.phase).isNotInstanceOf(ScenePhase.Failed::class.java)
        val reopened = source()
        assertThat(reopened.state.value.isServed).isFalse()

        scenes.failures.clear()
        reopened.show(SceneKind.entries)

        assertThat(reopened.state.value.isServed).isTrue()
        assertThat(memory.isAbsent()).isFalse()
    }

    @Test
    fun `une panne n'apprend rien du serveur`() = runTest {
        listOf(IOException("réseau"), KernelServiceError.Unavailable, KernelServiceError.Server(500)).forEach { failure ->
            val memory = InMemorySceneLibraryMemory()
            val source = SceneSource(FakeScenes().apply { failures[SceneKind.REEL] = failure }, SceneMediaCache(), owner = { "me" }, memory = memory)

            source.show(listOf(SceneKind.REEL))

            assertThat(source.state.value.isServed).isTrue()
            assertThat(memory.isAbsent()).isFalse()
        }
    }

    @Test
    fun `un genre en echec n'empeche pas les autres d'etre servis`() = runTest {
        val scenes = FakeScenes().apply {
            pages[SceneKind.STORY to null] = ScenePage(listOf(story1), null)
            failures[SceneKind.REEL] = IOException("réseau")
        }
        val source = source(scenes)

        source.show(listOf(SceneKind.STORY, SceneKind.REEL))

        assertThat(source.state.value.phase).isEqualTo(ScenePhase.Loaded(listOf(story1)))
    }

    @Test
    fun `la page suivante se lit au bout de la liste, puis la suite s'arrete`() = runTest {
        val scenes = FakeScenes().apply {
            pages[SceneKind.STORY to null] = ScenePage(listOf(story1), "c1")
            pages[SceneKind.STORY to "c1"] = ScenePage(listOf(story2), null)
        }
        val source = source(scenes)
        source.show(listOf(SceneKind.STORY))
        assertThat(source.state.value.hasMore).isTrue()

        source.loadMore()

        assertThat(source.state.value.phase.items.map { it.id }).containsExactly("s1", "s2").inOrder()
        assertThat(source.state.value.hasMore).isFalse()
        source.loadMore()
        assertThat(scenes.calls.map { it.second }).containsExactly(null, "c1").inOrder()
    }

    @Test
    fun `une reponse d'une puce quittee ne peint jamais la suivante`() = runTest {
        val storiesGate = CompletableDeferred<Unit>()
        val scenes = FakeScenes().apply {
            pages[SceneKind.STORY to null] = ScenePage(listOf(story1), null)
            pages[SceneKind.REEL to null] = ScenePage(listOf(reel1), null)
            gate = storiesGate
        }
        val source = source(scenes)
        val stories = launch { source.show(listOf(SceneKind.STORY)) }
        testScheduler.runCurrent()
        scenes.gate = null

        source.show(listOf(SceneKind.REEL))
        storiesGate.complete(Unit)
        stories.join()

        assertThat(source.state.value.phase).isEqualTo(ScenePhase.Loaded(listOf(reel1)))
        assertThat(source.state.value.kinds).containsExactly(SceneKind.REEL)
    }

    @Test
    fun `une recherche garde ce qui est montre, relit avec q, et ne s'ecrit pas dans le cache`() = runTest {
        val scenes = FakeScenes().apply { pages[SceneKind.STORY to null] = ScenePage(listOf(story1, story2), null) }
        val cache = SceneMediaCache()
        val source = source(scenes, cache)
        source.show(listOf(SceneKind.STORY))
        scenes.pages[SceneKind.STORY to null] = ScenePage(listOf(story2), null)

        source.show(listOf(SceneKind.STORY), query = "  plage ")

        assertThat(scenes.calls.last()).isEqualTo(Triple(SceneKind.STORY, null, "plage"))
        assertThat(source.state.value.servedQuery).isEqualTo("plage")
        assertThat(source.state.value.phase).isEqualTo(ScenePhase.Loaded(listOf(story2)))
        assertThat(cache.items(listOf(SceneKind.STORY), "me")).containsExactly(story1, story2).inOrder()
    }

    @Test
    fun `la deconnexion purge la memoire du compte sortant`() = runTest {
        val scenes = FakeScenes().apply { pages[SceneKind.STORY to null] = ScenePage(listOf(story1), null) }
        val cache = SceneMediaCache()
        source(scenes, cache).show(listOf(SceneKind.STORY))

        cache.purge()

        assertThat(cache.items(listOf(SceneKind.STORY), "me")).isNull()
        assertThat(cache.freshReading(listOf(SceneKind.STORY), "me", now = 10_000L)).isNull()
    }
}
