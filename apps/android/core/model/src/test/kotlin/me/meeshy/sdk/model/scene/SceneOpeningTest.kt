package me.meeshy.sdk.model.scene

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PostType
import org.junit.Test

class SceneOpeningTest {

    private val postId = "507f1f77bcf86cd799439011"

    @Test
    fun `chaque forme d'un lien ouvre son adresse et se lit par son titre, sinon par son hote`() {
        val titled = SceneLink.slots("https://www.example.org/a?b=c", "La page").orEmpty()
        val bare = SceneLink.slots("https://www.example.org/a?b=c").orEmpty()
        SceneLinkStyle.ordered.forEach { form ->
            assertThat(SceneOpening.of(form, titled)).isEqualTo(SceneOpening.Link("https://www.example.org/a?b=c", "La page"))
            assertThat(SceneOpening.of(form, bare)).isEqualTo(SceneOpening.Link("https://www.example.org/a?b=c", "example.org"))
        }
    }

    @Test
    fun `une carte de publication ouvre la publication, une autre forme de la meme adresse ouvre le lien`() {
        val slots = SceneContentCard.slots("https://meeshy.me", PostType.REEL, postId)
        val opening = SceneOpening.of(SceneLinkStyle.CARD, slots)
        assertThat(opening).isEqualTo(SceneOpening.Publication(SceneContentRef(postId, PostType.REEL), slots.getValue(SceneLink.URL_SLOT)))
        assertThat(SceneOpening.of(SceneLinkStyle.PILL, slots)).isInstanceOf(SceneOpening.Link::class.java)
    }

    @Test
    fun `une adresse hostile, un autre gabarit ou un emoji n'ouvrent rien`() {
        listOf("javascript:alert(1)", "https://banque.fr@pirate.io", "intent://x", "", " ").forEach { url ->
            assertThat(SceneOpening.of(SceneLinkStyle.CARD, mapOf(SceneLink.URL_SLOT to url))).isNull()
        }
        val safe = mapOf(SceneLink.URL_SLOT to "https://example.org")
        listOf("", "text.classic", "link.inconnu").forEach { assertThat(SceneOpening.of(it, safe)).isNull() }
    }

    @Test
    fun `seul un texte qui nomme une personne ouvre un profil`() {
        assertThat(SceneOpening.of("@amina ", "u1")).isEqualTo(SceneOpening.Profile("u1", "@amina"))
        listOf(null, "", "  ").forEach { assertThat(SceneOpening.of("@amina", it)).isNull() }
    }
}
