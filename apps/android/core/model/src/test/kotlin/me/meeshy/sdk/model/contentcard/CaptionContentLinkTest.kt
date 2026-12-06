package me.meeshy.sdk.model.contentcard

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.sdk.model.text.LinkDisplay
import org.junit.Test

/**
 * **La légende d'une story ou d'un réel déplie son premier lien de contenu en carte** (#19363, décision porteur #21305 :
 * la carte remplace le lien, y compris dans une story). Le lien élu est le premier qui désigne un contenu Meeshy, jamais
 * le contenu qui porte la légende ; son adresse quitte le texte LU, le texte qui l'entoure reste. La carte compacte a un
 * cadre de hauteur fixe dans tous ses états : la légende ne saute pas quand la carte arrive, échoue ou disparaît.
 */
class CaptionContentLinkTest {

    private val story = "66f0c0ffee0000000000c0de"
    private val reel = "66f0c0ffee0000000000beef"

    @Test
    fun `the first content link of a caption is elected, past the links that designate no content`() {
        val link = ContentTextLink.first(
            urls = listOf("https://example.org/a", "https://meeshy.me/reel/$reel", "https://meeshy.me/post/$story"),
            excludedPostId = null,
        )

        assertThat(link).isEqualTo(ContentTextLink("https://meeshy.me/reel/$reel", ContentLinkTarget.Content(reel, PostType.REEL)))
    }

    @Test
    fun `a caption never elects the content that carries it, and the next content link takes its place`() {
        val link = ContentTextLink.first(
            urls = listOf("https://meeshy.me/story/$story", "https://meeshy.me/reel/$reel"),
            excludedPostId = story.uppercase(),
        )

        assertThat(link?.target).isEqualTo(ContentLinkTarget.Content(reel, PostType.REEL))
    }

    @Test
    fun `a caption with no content link elects nothing`() {
        assertThat(ContentTextLink.first(listOf("https://example.org"), excludedPostId = story)).isNull()
        assertThat(ContentTextLink.first(emptyList(), excludedPostId = null)).isNull()
    }

    @Test
    fun `a tracked link is a candidate, resolved later by the card`() {
        assertThat(ContentTextLink.first(listOf("https://meeshy.me/l/Ab3xYz"), excludedPostId = story)?.target)
            .isEqualTo(ContentLinkTarget.Tracked("Ab3xYz"))
    }

    @Test
    fun `the read caption loses the address its card shows, and keeps the words around it`() {
        val url = "https://meeshy.me/reel/$reel"
        val link = ContentTextLink(url, ContentLinkTarget.Content(reel, PostType.REEL))

        assertThat(link.shownText("Regardez ça $url avant ce soir")).isEqualTo("Regardez ça avant ce soir")
        assertThat(link.shownText("Au marché\n🔗 Réel de Béa : $url")).isEqualTo("Au marché")
        assertThat(link.shownText(url)).isEmpty()
    }

    @Test
    fun `the post text keeps electing through the same law`() {
        val target = PostTextContentLink.target(
            urls = listOf("https://meeshy.me/post/$story", "https://meeshy.me/reel/$reel"),
            embedsVideo = false,
            postId = story,
        )

        assertThat(target).isEqualTo(ContentLinkTarget.Content(reel, PostType.REEL))
    }

    private fun cardOf(id: String, type: String = "REEL") = ContentCardProjection.of(
        ApiPost(id = id, type = type, content = "Au marché", author = ApiAuthor(id = "u2", displayName = "Béa")),
        prefs = null,
        linkType = null,
    )

    @Test
    fun `a served card shows in the caption`() {
        val card = cardOf(reel)

        assertThat(CaptionContentCardPhase.of(ContentLinkCardState.Card(card), excludedPostId = story))
            .isEqualTo(CaptionContentCardPhase.Card(card))
    }

    @Test
    fun `a tracked link that resolves to the content carrying the caption gives its address back, never its own card`() {
        assertThat(CaptionContentCardPhase.of(ContentLinkCardState.Card(cardOf(story, "STORY")), excludedPostId = story))
            .isEqualTo(CaptionContentCardPhase.Link)
    }

    @Test
    fun `loading and unavailable keep their own phase`() {
        assertThat(CaptionContentCardPhase.of(ContentLinkCardState.Loading, story)).isEqualTo(CaptionContentCardPhase.Loading)
        assertThat(CaptionContentCardPhase.of(ContentLinkCardState.Unavailable(PostType.REEL), story))
            .isEqualTo(CaptionContentCardPhase.Unavailable(PostType.REEL))
    }

    @Test
    fun `a failure or a link that leads elsewhere gives the address back, as a link the reader can touch`() {
        assertThat(CaptionContentCardPhase.of(ContentLinkCardState.Failed, story)).isEqualTo(CaptionContentCardPhase.Link)
        assertThat(CaptionContentCardPhase.of(ContentLinkCardState.NotContent, story)).isEqualTo(CaptionContentCardPhase.Link)
    }

    @Test
    fun `every visible phase sits in the same frame, a touch target of at least 48 dp`() {
        assertThat(CaptionContentCardPhase.HEIGHT_DP).isAtLeast(48)
        assertThat(CaptionContentCardPhase.THUMBNAIL_DP).isEqualTo(40)
    }

    @Test
    fun `an elected link never leaves the frame empty, whatever its card becomes`() {
        val states = listOf(
            ContentLinkCardState.Loading,
            ContentLinkCardState.Unavailable(null),
            ContentLinkCardState.Failed,
            ContentLinkCardState.NotContent,
            ContentLinkCardState.Card(cardOf(reel)),
            ContentLinkCardState.Card(cardOf(story, "STORY")),
        )

        assertThat(states.map { CaptionContentCardPhase.of(it, excludedPostId = story)::class }.toSet()).containsExactly(
            CaptionContentCardPhase.Loading::class,
            CaptionContentCardPhase.Unavailable::class,
            CaptionContentCardPhase.Link::class,
            CaptionContentCardPhase.Card::class,
        )
    }

    @Test
    fun `an address the card cannot replace is read and opened through the link law`() {
        val url = "https://meeshy.me/reel/$reel"
        val link = ContentTextLink(url, ContentLinkTarget.Content(reel, PostType.REEL))

        assertThat(link.display(mapOf(url to "Ab3xYz")))
            .isEqualTo(LinkDisplay("m+Ab3xYz", "https://meeshy.me/l/Ab3xYz", isTracked = true))
        assertThat(link.display(trackedLinks = null)).isEqualTo(LinkDisplay(url, url, isTracked = false))
    }

    @Test
    fun `opening the card of a tracked address goes through its tracked link, so its click is counted`() {
        val url = "https://meeshy.me/reel/$reel"
        val content = ContentLinkTarget.Content(reel, PostType.REEL)
        val link = ContentTextLink(url, content)

        assertThat(link.openedTarget(mapOf(url to "Ab3xYz"))).isEqualTo(ContentLinkTarget.Tracked("Ab3xYz"))
        assertThat(link.openedTarget(trackedLinks = null)).isEqualTo(content)
        assertThat(link.openedTarget(mapOf("https://example.org" to "Ab3xYz"))).isEqualTo(content)
        assertThat(link.openedTarget(mapOf(url to "not a token!"))).isEqualTo(content)
    }
}
