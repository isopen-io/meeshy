package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardProjection
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.scene.SceneLinkFacts
import me.meeshy.ui.component.contentcard.ContentLinkCards
import org.junit.Test

/** #26804, #26806 — ce qu'une adresse posée apprend : la publication d'un lien suivi, sinon le titre de sa page, sinon rien. */
class SceneLinkFactsReaderTest {

    private class Cards(private val seen: Flow<ContentLinkCardState>) : ContentLinkCards {
        override fun initial(target: ContentLinkTarget): ContentLinkCardState = ContentLinkCardState.Loading
        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = seen
        override fun open(card: ContentCard, target: ContentLinkTarget) = Unit
    }

    private val post = "66f0c0ffee0000000000beef"
    private val served = ContentLinkCardState.Card(
        ContentCardProjection.of(ApiPost(id = post, type = "REEL", content = "Au marché", author = ApiAuthor(id = "u2")), prefs = null, linkType = null),
    )

    private suspend fun read(url: String, cards: ContentLinkCards? = null, title: suspend (String) -> String? = { null }) =
        SceneLinkFactsReader(cards, pageTitle = title).read(SceneLink.typed(url)!!)

    @Test
    fun `a page gives its title, trimmed`() = runTest {
        assertThat(read("https://exemple.fr") { "  Le menu " }).isEqualTo(SceneLinkFacts(title = "Le menu"))
        assertThat(read("https://exemple.fr") { "  " }).isEqualTo(SceneLinkFacts.None)
    }

    @Test
    fun `a followed link gives the publication behind it, once it has settled`() = runTest {
        val cards = Cards(flowOf(ContentLinkCardState.Loading, served))
        val facts = read("https://meeshy.me/l/abc123", cards) { error("une publication n'a pas de titre de page") }

        assertThat(facts).isEqualTo(SceneLinkFacts(publication = SceneContentRef(post, PostType.REEL)))
    }

    @Test
    fun `a followed link that leads elsewhere, or that the author may not see, gives nothing`() = runTest {
        listOf(ContentLinkCardState.NotContent, ContentLinkCardState.Unavailable(null), ContentLinkCardState.Failed).forEach { state ->
            assertThat(read("https://meeshy.me/l/abc123", Cards(flowOf(state)))).isEqualTo(SceneLinkFacts.None)
        }
        assertThat(read("https://meeshy.me/l/abc123")).isEqualTo(SceneLinkFacts.None)
    }

    @Test
    fun `a page that fails or never answers poses the link with its host alone`() = runTest {
        assertThat(read("https://exemple.fr") { error("réseau") }).isEqualTo(SceneLinkFacts.None)
        assertThat(read("https://exemple.fr") { awaitCancellation() }).isEqualTo(SceneLinkFacts.None)
        assertThat(read("https://meeshy.me/l/abc123", Cards(flow { awaitCancellation() }))).isEqualTo(SceneLinkFacts.None)
    }
}
