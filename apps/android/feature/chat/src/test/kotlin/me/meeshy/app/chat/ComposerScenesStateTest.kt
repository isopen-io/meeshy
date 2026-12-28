package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import me.meeshy.core.kernel.scenes.SceneKind
import me.meeshy.core.kernel.scenes.SceneMedia
import me.meeshy.core.kernel.scenes.SceneMediaCache
import me.meeshy.core.kernel.scenes.ScenePage
import me.meeshy.core.kernel.scenes.SceneSource
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import org.junit.Test

/** Les puces de mes publications dans l'onglet Meeshy (#24446). */
class ComposerScenesStateTest {
    private var typed = ""
    private val asked = mutableListOf<Pair<SceneKind, String?>>()
    private val source = SceneSource({ kind, _, query ->
        asked += kind to query
        ScenePage(listOf(media(kind.wire, kind)).filter { query == null || kind == SceneKind.REEL }, null)
    }, SceneMediaCache(), owner = { "moi" })

    private fun media(id: String, kind: SceneKind) = SceneMedia(
        id = id, mimeType = "image/jpeg", fileUrl = "/f/$id.jpg?t=1",
        origin = SceneMedia.Origin("p-$id", kind.wire.uppercase(), "2026-12-01T10:00:00.000Z", 0, 1, excerpt = "La plage"),
    )

    private fun shown(filter: ComposerFilesFilter, block: suspend (ComposerScenesState) -> Unit) = runBlocking {
        val state = ComposerScenesState(source) { typed }
        val following = launch(start = CoroutineStart.UNDISPATCHED) { state.follow() }
        state.show(filter)
        yield()
        block(state)
        following.cancel()
    }

    @Test
    fun `chaque puce lit ses genres`() {
        shown(ComposerFilesFilter.STORIES) { state -> assertThat(state.shown.map { it.kind }).containsExactly(SceneKind.STORY) }
        assertThat(asked.map { it.first }).containsExactly(SceneKind.STORY)
        shown(ComposerFilesFilter.SCENES) { state -> assertThat(state.shown.map { it.kind }.toSet()).isEqualTo(SceneKind.entries.toSet()) }
    }

    @Test
    fun `ce qui est écrit part à la passerelle, dont la réponse se montre telle quelle`() {
        typed = " vague "
        shown(ComposerFilesFilter.SCENES) { state ->
            assertThat(asked.map { it.second }.toSet()).containsExactly("vague")
            assertThat(state.concluded).isTrue()
            assertThat(state.shown.map { it.kind }).containsExactly(SceneKind.REEL)
        }
    }

    @Test
    fun `un média publié se joint sous son nom, sans conversation`() {
        val file = media("mer", SceneKind.POST).asShareableFile()
        assertThat(file.name).isEqualTo("mer.jpg")
        assertThat(file.isPublished).isTrue()
        assertThat(file.sourceKey).isEqualTo("attachment:mer")
    }
}
