package me.meeshy.sdk.model.scene

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardAuthor
import me.meeshy.sdk.model.contentcard.ContentCardMedia
import me.meeshy.sdk.model.contentcard.ContentCardPage
import me.meeshy.sdk.model.contentcard.ContentCardStats
import me.meeshy.sdk.model.contentcard.ContentCardVisual
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import org.junit.Test

/** Ce que la carte d'une publication posée montre, ouvre et compte (#26806). */
class SceneContentReachTest {

    private fun card(isPublic: Boolean = false, text: String = "Bonjour", mood: String? = null) = ContentCard(
        postId = "p1",
        type = PostType.POST,
        author = ContentCardAuthor("u1", "Awa", null),
        text = text,
        moodEmoji = mood,
        media = null,
        stats = ContentCardStats(views = 12, likes = 3, comments = 1, bookmarks = 0, isBookmarkedByMe = false),
        createdAtIso = null,
        isPublic = isPublic,
    )

    private fun ready(isPublic: Boolean = false) = ContentLinkCardState.Card(card(isPublic))

    @Test
    fun `le lecteur voit la publication qu'on lui sert`() {
        assertThat(SceneContentReach.face(ready(), engraved = false)).isEqualTo(SceneContentFace.Ready(card()))
    }

    @Test
    fun `tant que rien n'est servi, la carte reste neutre`() {
        listOf(ContentLinkCardState.Loading, ContentLinkCardState.Failed, ContentLinkCardState.NotContent, null).forEach {
            assertThat(SceneContentReach.face(it, engraved = false)).isEqualTo(SceneContentFace.Neutral)
        }
    }

    @Test
    fun `une publication supprimee, expiree ou interdite se dit indisponible`() {
        assertThat(SceneContentReach.face(ContentLinkCardState.Unavailable(PostType.STORY), engraved = false))
            .isEqualTo(SceneContentFace.Unavailable)
    }

    @Test
    fun `une image qui part ne montre qu'une publication publique`() {
        assertThat(SceneContentReach.face(ready(isPublic = true), engraved = true)).isInstanceOf(SceneContentFace.Ready::class.java)
        assertThat(SceneContentReach.face(ready(isPublic = false), engraved = true)).isEqualTo(SceneContentFace.Neutral)
        assertThat(SceneContentReach.face(ContentLinkCardState.Unavailable(PostType.POST), engraved = true)).isEqualTo(SceneContentFace.Neutral)
    }

    @Test
    fun `une carte dans la carte d'une carte reste neutre`() {
        assertThat(SceneContentReach.face(ready(isPublic = true), engraved = false, nested = true)).isEqualTo(SceneContentFace.Neutral)
    }

    @Test
    fun `une impression ne se compte que pour une carte montree dans la scene regardee`() {
        val shown = SceneContentFace.Ready(card())
        assertThat(SceneContentReach.countedPostId(shown, isOnScreen = true)).isEqualTo("p1")
        assertThat(SceneContentReach.countedPostId(shown, isOnScreen = false)).isNull()
        assertThat(SceneContentReach.countedPostId(SceneContentFace.Neutral, isOnScreen = true)).isNull()
        assertThat(SceneContentReach.countedPostId(SceneContentFace.Unavailable, isOnScreen = true)).isNull()
    }

    @Test
    fun `une carte indisponible n'ouvre rien, une carte qui se charge si`() {
        assertThat(SceneContentReach.mayOpen(SceneContentFace.Unavailable)).isFalse()
        assertThat(SceneContentReach.mayOpen(SceneContentFace.Neutral)).isTrue()
        assertThat(SceneContentReach.mayOpen(SceneContentFace.Ready(card()))).isTrue()
    }

    @Test
    fun `la description porte l'humeur puis le texte servi`() {
        assertThat(SceneContentReach.description(card(text = " Bonjour ", mood = "🎉"))).isEqualTo("🎉 Bonjour")
        assertThat(SceneContentReach.description(card(text = "", mood = "🎉"))).isEqualTo("🎉")
        assertThat(SceneContentReach.description(card(text = "Bonjour"))).isEqualTo("Bonjour")
    }

    @Test
    fun `la couverture est la premiere image, sinon la scene arretee, sinon le fond du type`() {
        val image = media(url = "a.jpg")
        fun cover(visual: ContentCardVisual) = SceneContentReach.cover(card().copy(visual = visual))
        assertThat(cover(ContentCardVisual.Media(image))).isEqualTo(ContentCardPage.Media(image))
        assertThat(cover(ContentCardVisual.Slideshow(listOf(ContentCardPage.Media(image), ContentCardPage.Scene(1))))).isEqualTo(ContentCardPage.Media(image))
        assertThat(cover(ContentCardVisual.Scene(0))).isEqualTo(ContentCardPage.Scene(0))
        assertThat(cover(ContentCardVisual.Media(media(url = null)))).isNull()
        assertThat(cover(ContentCardVisual.Sound("s", "s.m4a", null))).isNull()
        assertThat(cover(ContentCardVisual.None)).isNull()
    }

    private fun media(url: String?) =
        ContentCardMedia(imageUrl = url, thumbHash = null, isVideo = false, durationSeconds = null, aspectRatio = 1f, maxHeightDp = 350, extraCount = 0)
}
