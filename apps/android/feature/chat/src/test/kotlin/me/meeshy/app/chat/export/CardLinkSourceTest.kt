package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.runTest
import me.meeshy.app.chat.LinkPreviewStore
import me.meeshy.sdk.link.LinkPreviewFetcher
import me.meeshy.sdk.link.LinkPreviewOutcome
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardAuthor
import me.meeshy.sdk.model.contentcard.ContentCardMedia
import me.meeshy.sdk.model.contentcard.ContentCardStats
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.sdk.model.imagine.CardKind
import me.meeshy.ui.component.contentcard.ContentLinkCards
import org.junit.Test

/** #26088 — un site externe ne se demande qu'avec le droit de le faire ; une publication ne s'image que publique. */
class CardLinkSourceTest {

    private val site = "https://exemple.test/article"
    private val post = "https://meeshy.me/feeds/post/507f1f77bcf86cd799439011"
    private val asked = mutableListOf<String>()

    private fun card(isPublic: Boolean) = ContentCard(
        postId = "507f1f77bcf86cd799439011", type = PostType.REEL, author = ContentCardAuthor("u1", "Awa", "https://cdn.test/a.jpg"), text = "Dakar",
        moodEmoji = null,
        media = ContentCardMedia("https://cdn.test/r.jpg", null, isVideo = true, durationSeconds = 24, aspectRatio = 0.5625f, maxHeightDp = 420, extraCount = 0),
        stats = ContentCardStats(views = 9, likes = 4, comments = 1, bookmarks = 2, isBookmarkedByMe = true), createdAtIso = null, isPublic = isPublic,
    )

    private class Cards(private val state: ContentLinkCardState) : ContentLinkCards {
        override fun initial(target: ContentLinkTarget) = state
        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = flowOf(state)
        override fun open(card: ContentCard, target: ContentLinkTarget) = Unit
    }

    private fun site(asked: MutableList<String>) = object : LinkPreviewFetcher {
        override suspend fun fetch(url: String): LinkPreviewOutcome = LinkPreviewOutcome.Empty.also { asked += url }
    }

    private suspend fun answers(url: String, asksSite: Boolean, cards: ContentLinkCards? = null): List<CardLinkAnswer> {
        val store = LinkPreviewStore(CoroutineScope(Dispatchers.Unconfined), fetcher = site(asked))
        val heard = mutableListOf<CardLinkAnswer>()
        CardLinkSource(store, cards, { it.id }, mediaBaseUrl = null, asksSite = asksSite, load = { null }).read(url) { heard += it }
        return heard
    }

    @Test
    fun `an encrypted exchange or a refused preference never asks a site`() = runTest {
        assertThat(mayAskSite(prefersPreviews = true, sealed = false)).isTrue()
        assertThat(mayAskSite(prefersPreviews = true, sealed = true)).isFalse()
        assertThat(mayAskSite(prefersPreviews = false, sealed = false)).isFalse()

        val answer = answers(site, asksSite = false).single()
        assertThat(asked).isEmpty()
        assertThat(answer.preview).isNull()
        assertThat(answer.settled).isTrue()
    }

    @Test
    fun `an open exchange asks once`() = runTest {
        answers(site, asksSite = true)
        assertThat(asked).hasSize(1)
    }

    @Test
    fun `a public publication becomes its conversation card, its reader left out`() = runTest {
        val content = checkNotNull(answers(post, asksSite = false, Cards(ContentLinkCardState.Card(card(isPublic = true)))).last().preview?.content)

        assertThat(asked).isEmpty()
        assertThat(content.kind).isEqualTo(CardKind.REEL)
        assertThat(content.author).isEqualTo("Awa")
        assertThat(content.ratio).isEqualTo(2.0 / 3.0)
        assertThat(content.video?.seconds).isEqualTo(24.0)
        assertThat(content.likes to content.favorites).isEqualTo(4 to 2)
    }

    @Test
    fun `a reserved publication is never written on an image`() = runTest {
        val cards = Cards(ContentLinkCardState.Card(card(isPublic = false)))
        assertThat(answers(post, asksSite = false, cards).single().preview).isNull()
        assertThat(CardLinkSource(LinkPreviewStore(CoroutineScope(Dispatchers.Unconfined)), cards, { it.id }, null, asksSite = false, load = { null }).held(post)).isNull()
    }
}
