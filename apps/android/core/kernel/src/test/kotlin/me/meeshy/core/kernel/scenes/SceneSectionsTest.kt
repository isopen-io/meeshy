package me.meeshy.core.kernel.scenes

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.KernelLinkMark
import org.junit.Test

/** #24446 — mes publications par scène, et le lien que chacune laisse au Kernel. */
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

    /** #26059 : un lien, jamais une copie — la même règle pour une page coupée et pour la copie d'une story d'un autre. */
    @Test
    fun `a scene keeps the link of its whole publication, whatever media is touched`() {
        val section = SceneSections.of(listOf(media("a", "p1", 0, 3, "story"), media("b", "p1", 1, 3, "story", copy = true, excerpt = "La Plage"))).single()
        assertThat(section.mark()).isEqualTo(KernelLinkMark(KernelLinkMark.Subject.PUBLICATION, "p1", "STORY", "", "La Plage"))
    }

    @Test
    fun `what is typed filters by the first line until the server has answered it`() {
        val sections = SceneSections.of(listOf(media("a", "p1", excerpt = "La Plage"), media("b", "p2")))
        assertThat(SceneSections.shown(sections, servedQuery = "", typed = " plage ").map { it.postId }).containsExactly("p1")
        assertThat(SceneSections.shown(sections, servedQuery = "plage", typed = "plage")).hasSize(2)
        assertThat(SceneSections.shown(sections, servedQuery = "", typed = " ")).hasSize(2)
    }
}
