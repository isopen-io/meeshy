package me.meeshy.ui.component.viewer

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.CaptionContentCardPhase
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardProjection
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.ui.component.contentcard.CAPTION_CONTENT_CARD_TAG
import me.meeshy.ui.component.contentcard.CaptionContentCardScope
import me.meeshy.ui.component.contentcard.ContentLinkCards
import me.meeshy.ui.component.contentcard.LocalContentLinkCards
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * **La légende d'un réel ou d'une story montre la carte de son lien de contenu** (#19363, décision porteur #21305) : la
 * carte compacte sous le texte, par la même couture que la bulle ; l'adresse quitte le texte lu ; la carte ne prend
 * que son propre cadre — un toucher sur elle ouvre le contenu sans avancer ni mettre en pause le lecteur, un toucher à
 * côté reste au lecteur — et son cadre a la même hauteur dans tous ses états.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
class MediaCaptionContentCardTest {

    @get:Rule
    val compose = createComposeRule()

    private val story = "66f0c0ffee0000000000c0de"
    private val reel = "66f0c0ffee0000000000beef"
    private val reelUrl = "https://meeshy.me/reel/$reel"

    private class FakeCards(private val state: ContentLinkCardState) : ContentLinkCards {
        val requested = mutableListOf<ContentLinkTarget>()
        val opened = mutableListOf<String>()
        val openedTargets = mutableListOf<ContentLinkTarget>()

        override fun initial(target: ContentLinkTarget): ContentLinkCardState {
            requested += target
            return state
        }

        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = flowOf(state)

        override fun open(card: ContentCard, target: ContentLinkTarget) {
            opened += card.postId
            openedTargets += target
        }
    }

    private class FakeUris : UriHandler {
        val opened = mutableListOf<String>()
        override fun openUri(uri: String) {
            opened += uri
        }
    }

    private fun served(postId: String, type: String = "REEL") = ContentLinkCardState.Card(
        ContentCardProjection.of(
            ApiPost(id = postId, type = type, content = "Au marché", author = ApiAuthor(id = "u2", displayName = "Béa")),
            prefs = null,
            linkType = null,
        ),
    )

    private var readerTaps = 0

    private fun show(
        caption: String,
        cards: ContentLinkCards?,
        uris: UriHandler = FakeUris(),
        trackedLinks: Map<String, String>? = null,
    ) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalContentLinkCards provides cards, LocalUriHandler provides uris) {
                    Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { readerTaps += 1 } }) {
                        MediaCaptionOverlay(
                            caption = caption,
                            expanded = false,
                            onToggle = {},
                            trackedLinks = trackedLinks,
                            contentCard = CaptionContentCardScope(ownerPostId = story),
                        )
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the first content link of a caption becomes its card, and its address leaves the read text`() {
        val cards = FakeCards(served(reel))

        show("Regardez ça $reelUrl ce soir", cards)

        compose.onNodeWithContentDescription("Reel by Béa", substring = true).assertExists()
        compose.onNodeWithText("Regardez ça ce soir", substring = true).assertExists()
        compose.onNodeWithText(reelUrl, substring = true).assertDoesNotExist()
        assertThat(cards.requested).containsExactly(ContentLinkTarget.Content(reel, PostType.REEL))
    }

    @Test
    fun `a caption that is only the link is only its card`() {
        show(reelUrl, FakeCards(served(reel)))

        compose.onNodeWithContentDescription("Reel by Béa", substring = true).assertExists()
        compose.onNodeWithText(reelUrl, substring = true).assertDoesNotExist()
    }

    @Test
    fun `without a host for the cards, the address stays in the caption`() {
        show("Regardez ça $reelUrl", cards = null)

        compose.onNodeWithText(reelUrl, substring = true).assertExists()
        compose.onNodeWithTag(CAPTION_CONTENT_CARD_TAG).assertDoesNotExist()
    }

    @Test
    fun `a story never shows its own card, and keeps its own address`() {
        val cards = FakeCards(served(story, "STORY"))
        val own = "https://meeshy.me/story/$story"

        show("Ma story $own", cards)

        assertThat(cards.requested).isEmpty()
        compose.onNodeWithText(own, substring = true).assertExists()
    }

    @Test
    fun `touching the card opens its content and never reaches the reader`() {
        val cards = FakeCards(served(reel))
        show("Regardez $reelUrl", cards)

        compose.onNodeWithTag(CAPTION_CONTENT_CARD_TAG).performClick()
        compose.waitForIdle()

        assertThat(cards.opened).containsExactly(reel)
        assertThat(readerTaps).isEqualTo(0)
    }

    @Test
    fun `a touch beside the card stays the reader's`() {
        show("Regardez $reelUrl", FakeCards(served(reel)))

        compose.onRoot().performTouchInput { click(Offset(8f, 8f)) }
        compose.waitForIdle()

        assertThat(readerTaps).isEqualTo(1)
    }

    @Test
    fun `the card says itself once to TalkBack, as a button of at least 48 dp`() {
        show(reelUrl, FakeCards(served(reel)))

        compose.onNode(
            hasContentDescription("Reel by Béa. Au marché") and SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button),
        ).assertHasClickAction().assertHeightIsAtLeast(48.dp)
    }

    @Test
    fun `loading, unavailable, failure and the card keep the same height`() {
        val height = CaptionContentCardPhase.HEIGHT_DP.dp
        val states = listOf(
            ContentLinkCardState.Loading,
            ContentLinkCardState.Unavailable(PostType.REEL),
            ContentLinkCardState.Failed,
            served(reel),
        )
        var shown by mutableIntStateOf(0)
        compose.setContent {
            val cards = remember(shown) { FakeCards(states[shown]) }
            MeeshyTheme {
                CompositionLocalProvider(LocalContentLinkCards provides cards) {
                    MediaCaptionOverlay(
                        caption = "Regardez $reelUrl",
                        expanded = false,
                        onToggle = {},
                        contentCard = CaptionContentCardScope(ownerPostId = story),
                    )
                }
            }
        }
        states.indices.forEach { index ->
            shown = index
            compose.waitForIdle()
            compose.onNodeWithTag(CAPTION_CONTENT_CARD_TAG).assertHeightIsEqualTo(height)
        }
    }

    @Test
    fun `a card that could not load gives the address back, and touching it opens the link`() {
        val uris = FakeUris()
        show("Regardez $reelUrl", FakeCards(ContentLinkCardState.Failed), uris)

        compose.onNodeWithText(reelUrl, substring = true).assertExists()
        compose.onNodeWithTag(CAPTION_CONTENT_CARD_TAG).performClick()
        compose.waitForIdle()

        assertThat(uris.opened).containsExactly(reelUrl)
        assertThat(readerTaps).isEqualTo(0)
    }

    @Test
    fun `a tracked address the card could not load comes back as the reader reads it, and opens its tracked link`() {
        val uris = FakeUris()
        show("Regardez $reelUrl", FakeCards(ContentLinkCardState.Failed), uris, trackedLinks = mapOf(reelUrl to "Ab3xYz"))

        compose.onNodeWithText("m+Ab3xYz", substring = true).assertExists()
        compose.onNodeWithText(reelUrl, substring = true).assertDoesNotExist()
        compose.onNodeWithTag(CAPTION_CONTENT_CARD_TAG).performClick()
        compose.waitForIdle()

        assertThat(uris.opened).containsExactly("https://meeshy.me/l/Ab3xYz")
    }

    @Test
    fun `touching the card of a tracked address opens it through its tracked link, so its click is counted`() {
        val cards = FakeCards(served(reel))
        show("Regardez $reelUrl", cards, trackedLinks = mapOf(reelUrl to "Ab3xYz"))

        compose.onNodeWithTag(CAPTION_CONTENT_CARD_TAG).performClick()
        compose.waitForIdle()

        assertThat(cards.opened).containsExactly(reel)
        assertThat(cards.openedTargets).containsExactly(ContentLinkTarget.Tracked("Ab3xYz"))
    }

    @Test
    fun `a tracked link that leads back to the story itself keeps its address, in the same frame`() {
        val tracked = "https://meeshy.me/l/Zz9Story"
        val uris = FakeUris()
        show("Ma story $tracked", FakeCards(served(story, "STORY")), uris)

        compose.onNodeWithContentDescription("Story by Béa", substring = true).assertDoesNotExist()
        compose.onNodeWithText(tracked, substring = true).assertExists()
        compose.onNodeWithTag(CAPTION_CONTENT_CARD_TAG).assertHeightIsEqualTo(CaptionContentCardPhase.HEIGHT_DP.dp)
        compose.onNodeWithTag(CAPTION_CONTENT_CARD_TAG).performClick()
        compose.waitForIdle()

        assertThat(uris.opened).containsExactly(tracked)
        assertThat(readerTaps).isEqualTo(0)
    }
}
