package me.meeshy.sdk.model.scene

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import org.junit.Test

class SceneLinkPoseTest {

    private val postId = "65f0c0a1b2c3d4e5f6a7b8c9"
    private val article = requireNotNull(SceneLink.typed("https://www.exemple.org/article"))
    private val tracked = requireNotNull(SceneLink.typed("https://meeshy.me/l/abc123"))

    // region Ce qu'une adresse posée écrit

    @Test
    fun `un lien ordinaire garde son adresse, son hote et le titre de sa page`() {
        assertThat(SceneLinkPose.slots(article, SceneLinkFacts(title = "Un titre"))).containsExactly(
            SceneLink.URL_SLOT, "https://www.exemple.org/article",
            SceneLink.HOST_SLOT, "exemple.org",
            SceneLink.TITLE_SLOT, "Un titre",
        )
    }

    @Test
    fun `une adresse directe de publication en pose la carte, sans rien ecrire d'elle`() {
        val link = requireNotNull(SceneLink.typed("https://www.meeshy.me/reel/$postId?utm=x"))

        val slots = SceneLinkPose.slots(link, SceneLinkFacts(title = "Le titre que le site annonce"))

        assertThat(slots).containsExactly(
            SceneLink.URL_SLOT, "https://www.meeshy.me/reel/$postId",
            SceneLink.HOST_SLOT, "meeshy.me",
            SceneContentCard.CONTENT_SLOT, "REEL",
        )
    }

    @Test
    fun `une adresse ancienne dont le genre est inconnu se pose en post, puis prend le genre resolu`() {
        val link = requireNotNull(SceneLink.typed("https://meeshy.me/p/$postId"))

        assertThat(SceneContentCard.of(SceneLinkStyle.CARD, SceneLinkPose.slots(link))?.type).isEqualTo(PostType.POST)
        val resolved = SceneLinkPose.slots(link, SceneLinkFacts(publication = SceneContentRef(postId, PostType.STORY)))
        assertThat(SceneContentCard.of(SceneLinkStyle.CARD, resolved)).isEqualTo(SceneContentRef(postId, PostType.STORY))
    }

    @Test
    fun `un lien suivi reste un lien ordinaire tant que rien ne l'a resolu`() {
        assertThat(SceneContentCard.of(SceneLinkStyle.CARD, SceneLinkPose.slots(tracked))).isNull()
        val resolved = SceneLinkPose.slots(tracked, SceneLinkFacts(publication = SceneContentRef(postId, PostType.POST)))
        assertThat(resolved[SceneLink.URL_SLOT]).isEqualTo("https://meeshy.me/post/$postId")
        assertThat(SceneContentCard.of(SceneLinkStyle.CARD, resolved)?.postId).isEqualTo(postId)
    }

    // endregion

    // region Ce qui reste à demander au serveur

    @Test
    fun `seuls un lien suivi et un contenu sans genre se resolvent`() {
        assertThat(SceneLinkPose.toResolve(tracked.url)).isEqualTo(ContentLinkTarget.Tracked("abc123"))
        assertThat(SceneLinkPose.toResolve("https://meeshy.me/p/$postId")).isEqualTo(ContentLinkTarget.Content(postId, null))
        assertThat(SceneLinkPose.toResolve("https://meeshy.me/post/$postId")).isNull()
        assertThat(SceneLinkPose.toResolve(article.url)).isNull()
    }

    @Test
    fun `le titre ne se lit que pour une page du web, jamais pour un contenu Meeshy`() {
        assertThat(SceneLinkPose.readsPage(article.url)).isTrue()
        assertThat(SceneLinkPose.readsPage(tracked.url)).isFalse()
        assertThat(SceneLinkPose.readsPage("https://meeshy.me/post/$postId")).isFalse()
        assertThat(SceneLinkPose.readsPage("javascript:alert(1)")).isFalse()
    }

    // endregion

    // region L'échelle de pose

    @Test
    fun `un lien court se pose a l'echelle d'iOS, un titre long se reduit pour tenir dans la scene`() {
        val short = SceneLinkPose.slots(requireNotNull(SceneLink.typed("meeshy.me")))
        val long = SceneLinkPose.slots(article, SceneLinkFacts(title = "Le titre d'une page du web qui en dit beaucoup trop"))

        assertThat(SceneLinkPose.scale(short)).isEqualTo(1.0)
        assertThat(SceneLinkPose.scale(long)).isWithin(1e-6).of(0.86 * 1080 / (140 * (2.79 + 28 * 0.42)))
    }

    @Test
    fun `une lettre hors du plan de base compte pour une, dans un titre comme dans un hote`() {
        fun scale(title: String) = SceneLinkPose.scale(SceneLinkPose.slots(article, SceneLinkFacts(title = title)))

        assertThat(scale("😀".repeat(20))).isEqualTo(scale("a".repeat(20)))
        assertThat(SceneLinkPose.scale(mapOf(SceneLink.HOST_SLOT to "😀".repeat(20))))
            .isEqualTo(SceneLinkPose.scale(mapOf(SceneLink.HOST_SLOT to "a".repeat(20))))
    }

    @Test
    fun `le titre pose reste entier, seul le dessin le coupe`() {
        val title = "Le titre d'une page du web qui en dit beaucoup trop"

        assertThat(SceneLinkPose.slots(article, SceneLinkFacts(title = title))[SceneLink.TITLE_SLOT]).isEqualTo(title)
    }

    @Test
    fun `la carte d'une publication garde sa taille`() {
        val card = SceneContentCard.slots("https://meeshy.me", PostType.POST, postId)

        assertThat(SceneLinkPose.scale(card)).isEqualTo(1.0)
    }

    // endregion

    // region Ce qu'un lien montre

    @Test
    fun `l'hote se relit dans l'adresse - une charge ne ment pas sur la destination`() {
        val lying = mapOf(SceneLink.URL_SLOT to "https://pirate.io/x", SceneLink.HOST_SLOT to "meeshy.me")

        assertThat(SceneLinkFace.of(lying)).isEqualTo(SceneLinkFace(title = null, host = "pirate.io"))
    }

    @Test
    fun `sans adresse, la vignette de la feuille montre l'hote de l'exemple`() {
        assertThat(SceneLinkFace.of(mapOf(SceneLink.HOST_SLOT to "votre-lien.com", SceneLink.TITLE_SLOT to "Le titre")))
            .isEqualTo(SceneLinkFace(title = "Le titre", host = "votre-lien.com"))
    }

    @Test
    fun `un titre qui repete l'hote ne se dit pas deux fois, un titre long est borne`() {
        val echo = mapOf(SceneLink.URL_SLOT to "https://exemple.org", SceneLink.TITLE_SLOT to " exemple.org ")
        assertThat(SceneLinkFace.of(echo).title).isNull()

        val long = SceneLinkFace.of(mapOf(SceneLink.URL_SLOT to "https://exemple.org", SceneLink.TITLE_SLOT to "a".repeat(80)))
        assertThat(long.title).isEqualTo("a".repeat(27) + "…")
    }

    @Test
    fun `une paire de substitution n'est jamais coupee au milieu d'un titre`() {
        val face = SceneLinkFace.of(mapOf(SceneLink.URL_SLOT to "https://exemple.org", SceneLink.TITLE_SLOT to "😀".repeat(60)))

        assertThat(face.title).isEqualTo("😀".repeat(27) + "…")
    }

    // endregion

    @Test
    fun `le corps d'un lien vaut tout le cote du sticker, celui des autres gabarits sa part`() {
        assertThat(SceneStickerBody.fraction(SceneLinkStyle.PILL)).isEqualTo(1f)
        assertThat(SceneStickerBody.fraction("text.badge")).isEqualTo(0.16f)
        assertThat(SceneStickerBody.fraction("")).isEqualTo(0.16f)
    }
}
