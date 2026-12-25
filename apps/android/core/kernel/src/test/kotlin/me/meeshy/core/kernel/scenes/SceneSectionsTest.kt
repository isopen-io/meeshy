package me.meeshy.core.kernel.scenes

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #24446 — mes publications par scène, et ce que chacune laisse entrer dans le Kernel. */
class SceneSectionsTest {
    private fun media(id: String, post: String, index: Int = 0, count: Int = 1, type: String = "POST", at: String = "2026-12-01T10:00:00.000Z", copy: Boolean? = null, excerpt: String? = null) =
        SceneMedia(id = id, mimeType = "image/jpeg", fileUrl = "/f/$id.jpg", origin = SceneMedia.Origin(post, type, at, index, count, copy, excerpt))

    @Test
    fun `medias gather by publication, newest first, each once, in the order of the scene`() {
        val sections = SceneSections.of(
            listOf(
                media("b", "p1", index = 1, count = 2), media("a", "p1", index = 0, count = 2), media("a", "p1", index = 0, count = 2),
                media("r", "p2", type = "REEL", at = "2026-12-03T10:00:00.000Z"),
            ),
        )
        assertThat(sections.map { it.postId }).containsExactly("p2", "p1").inOrder()
        assertThat(sections.map { it.kind }).containsExactly(SceneKind.REEL, SceneKind.POST).inOrder()
        assertThat(sections.last().items.map { it.id }).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `a publication offers all its medias or the one touched`() {
        val section = SceneSections.of(listOf(media("a", "p1", 0, 2), media("b", "p1", 1, 2))).single()
        val keep = section.keep(section.items[1]) { "https://gate.test$it" }!!
        assertThat(keep.whole.map { it.url }).containsExactly("https://gate.test/f/a.jpg", "https://gate.test/f/b.jpg").inOrder()
        assertThat(keep.asksFirst).isTrue()
        assertThat(keep.shownPosition).isEqualTo(2)
    }

    @Test
    fun `a publication cut by the page offers the touched media alone`() {
        val section = SceneSections.of(listOf(media("a", "p1", 0, 3), media("b", "p1", 1, 3))).single()
        val keep = section.keep(section.items[0])!!
        assertThat(keep.whole.map { it.id }).containsExactly("a")
        assertThat(keep.asksFirst).isFalse()
    }

    @Test
    fun `the copy of another one's story closes the whole section, and so does a media from elsewhere`() {
        val section = SceneSections.of(listOf(media("a", "p1", 0, 2, "STORY"), media("b", "p1", 1, 2, "STORY", copy = true))).single()
        assertThat(section.keep(section.items[0])).isNull()
        assertThat(SceneSections.of(listOf(media("a", "p1"))).single().keep(media("z", "p9"))).isNull()
    }

    @Test
    fun `what is typed filters by the first line until the server has answered it`() {
        val sections = SceneSections.of(listOf(media("a", "p1", excerpt = "La Plage"), media("b", "p2")))
        assertThat(SceneSections.shown(sections, servedQuery = "", typed = " plage ").map { it.postId }).containsExactly("p1")
        assertThat(SceneSections.shown(sections, servedQuery = "plage", typed = "plage")).hasSize(2)
        assertThat(SceneSections.shown(sections, servedQuery = "", typed = " ")).hasSize(2)
    }
}
