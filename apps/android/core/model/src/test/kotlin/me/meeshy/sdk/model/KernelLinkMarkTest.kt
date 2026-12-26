package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #26059 (miroir de `KernelPublicationMark` et `KernelCommunityMark` d'iOS) — ce qu'« Ajouter au Kernel » retient d'une publication ou d'une communauté. */
class KernelLinkMarkTest {
    private val author = ApiAuthor(id = "u1", username = "awa", displayName = "Awa D.")

    private fun post(id: String = "p1", type: String? = "reel", content: String? = " Bonjour ") =
        ApiPost(id = id, type = type, author = author, content = content)

    @Test
    fun `a publication is kept by its link, whoever wrote it and with or without media`() {
        assertThat(KernelLinkMark.of(post())).isEqualTo(KernelLinkMark(KernelLinkMark.Subject.PUBLICATION, "p1", "REEL", "Awa D.", "Bonjour"))

        val scene = post().copy(media = listOf(ApiPostMedia(id = "m", fileUrl = "https://cdn.test/m")), storyEffects = StoryEffects(), copiesEphemeralSource = true)
        assertThat(KernelLinkMark.of(scene)).isEqualTo(KernelLinkMark.of(post()))
        assertThat(KernelLinkMark.of(post(), shown = "Hello")!!.excerpt).isEqualTo("Hello")
    }

    @Test
    fun `a missing type is a plain post, a blank text is no text`() {
        val mark = KernelLinkMark.of(post(type = "", content = "  "))!!
        assertThat(mark.type).isEqualTo("POST")
        assertThat(mark.excerpt).isNull()
    }

    @Test
    fun `what is not sent yet has no address to keep`() {
        assertThat(KernelLinkMark.of(post(id = ""))).isNull()
        assertThat(KernelLinkMark.of(post(id = ClientIdFormat.newCmid()))).isNull()
        assertThat(KernelLinkMark.of(StoryItem(id = "pending_1"), "Awa")).isNull()
    }

    @Test
    fun `a quoted publication, a story and a community each give their own link`() {
        val quoted = KernelLinkMark.of(ApiRepostOf(id = "r1", type = "POST", author = author, content = "Cité"))
        assertThat(quoted).isEqualTo(KernelLinkMark(KernelLinkMark.Subject.PUBLICATION, "r1", "POST", "Awa D.", "Cité"))

        val story = KernelLinkMark.of(StoryItem(id = "s1", content = "Vue", repostOfId = "x", copiesAnotherOnesWork = true), "Awa")
        assertThat(story).isEqualTo(KernelLinkMark(KernelLinkMark.Subject.PUBLICATION, "s1", "STORY", "Awa", "Vue"))

        val community = KernelLinkMark.of(Community(id = "c1", identifier = "mshy_cuisine", name = "Cuisine", description = "Recettes"))
        assertThat(community).isEqualTo(KernelLinkMark(KernelLinkMark.Subject.COMMUNITY, "c1", KernelLinkMark.COMMUNITY, "Cuisine", "Recettes"))
    }

    @Test
    fun `a mark never shows what it points to when it is printed`() {
        assertThat(KernelLinkMark.of(post()).toString()).isEqualTo("KernelLinkMark")
    }
}
