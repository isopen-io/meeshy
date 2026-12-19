package me.meeshy.app.stories

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardProjection
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.ui.component.contentcard.ContentLinkCards
import me.meeshy.ui.component.contentcard.LocalContentLinkCards
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * **La légende d'une story montre la carte de son lien de contenu** (#19363, décision porteur #21305 : « la carte
 * remplace le lien, y compris dans une story ») : l'adresse quitte le texte lu, et une story ne montre jamais sa propre
 * carte.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
class StoryCaptionContentCardTest {

    @get:Rule
    val compose = createComposeRule()

    private val story = "66f0c0ffee0000000000c0de"
    private val post = "66f0c0ffee0000000000beef"

    private class FakeCards(private val state: ContentLinkCardState) : ContentLinkCards {
        val requested = mutableListOf<ContentLinkTarget>()

        override fun initial(target: ContentLinkTarget): ContentLinkCardState {
            requested += target
            return state
        }

        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = flowOf(state)

        override fun open(card: ContentCard, target: ContentLinkTarget) = Unit
    }

    private fun served(postId: String, type: String) = ContentLinkCardState.Card(
        ContentCardProjection.of(
            ApiPost(id = postId, type = type, content = "Au marché", author = ApiAuthor(id = "u2", displayName = "Béa")),
            prefs = null,
            linkType = null,
        ),
    )

    private fun show(text: String, cards: ContentLinkCards) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalContentLinkCards provides cards) {
                    StoryCaptionOverlay(text = text, expanded = false, onToggle = {}, storyId = story)
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a post linked in a story caption shows its card, and its address leaves the caption`() {
        val url = "https://meeshy.me/post/$post"
        val cards = FakeCards(served(post, "POST"))

        show("Lisez ça $url", cards)

        compose.onNodeWithContentDescription("Post by Béa", substring = true).assertExists()
        compose.onNodeWithText("Lisez ça", substring = true).assertExists()
        compose.onNodeWithText(url, substring = true).assertDoesNotExist()
        assertThat(cards.requested).containsExactly(ContentLinkTarget.Content(post, PostType.POST))
    }

    @Test
    fun `a story never shows its own card`() {
        val cards = FakeCards(served(story, "STORY"))

        show("Ma story https://meeshy.me/story/$story", cards)

        assertThat(cards.requested).isEmpty()
    }
}
