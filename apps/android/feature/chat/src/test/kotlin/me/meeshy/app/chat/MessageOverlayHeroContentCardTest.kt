package me.meeshy.app.chat

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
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
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.DeliveryStatus
import me.meeshy.ui.component.contentcard.ContentLinkCards
import me.meeshy.ui.component.contentcard.LocalContentLinkCards
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La bulle mise en avant par l'appui long (iOS : la cellule du fil, telle qu'elle se montre) garde la CARTE d'un réel,
 * d'un post ou d'une story partagé, jamais son adresse brute (#22590).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MessageOverlayHeroContentCardTest {

    @get:Rule
    val compose = createComposeRule()

    private val id = "66f0c0ffee0000000000c0de"

    private class FakeContentCards(private val state: ContentLinkCardState) : ContentLinkCards {
        val requested = mutableListOf<ContentLinkTarget>()
        override fun initial(target: ContentLinkTarget): ContentLinkCardState {
            requested += target
            return state
        }
        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = flowOf(state)
        override fun open(card: ContentCard, target: ContentLinkTarget) = Unit
    }

    private val served = ContentLinkCardState.Card(
        ContentCardProjection.of(
            ApiPost(id = id, type = "REEL", content = "Bonjour", author = ApiAuthor(id = "u1", displayName = "Amani")),
            prefs = null,
            linkType = PostType.REEL,
        ),
    )

    private fun bubble(text: String) = BubbleContent(
        messageId = "m1",
        text = text,
        isOutgoing = false,
        isTranslated = false,
        originalText = null,
        senderName = null,
        showSenderName = false,
        isEdited = false,
        isDeleted = false,
        createdAtIso = null,
        deliveryStatus = DeliveryStatus.Sent,
    )

    private fun showHero(bubble: BubbleContent, cards: ContentLinkCards?) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalContentLinkCards provides cards) {
                    MessageOverlayHeroBubble(content = bubble, accentColor = MeeshyPalette.Indigo500)
                }
            }
        }
    }

    @Test
    fun `la bulle mise en avant d'un lien de reel montre la carte du reel`() {
        val cards = FakeContentCards(served)

        showHero(bubble("https://staging.meeshy.me/reel/$id"), cards)
        compose.waitForIdle()

        assertThat(cards.requested).containsExactly(ContentLinkTarget.Content(id, PostType.REEL))
    }

    @Test
    fun `un texte sans lien de contenu ne demande aucune carte`() {
        val cards = FakeContentCards(served)

        showHero(bubble("Bonjour à tous"), cards)
        compose.waitForIdle()

        assertThat(cards.requested).isEmpty()
    }
}
