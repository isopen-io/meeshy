package me.meeshy.ui.component.contentcard

import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextLayoutResult
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardAuthor
import me.meeshy.sdk.model.contentcard.ContentCardMedia
import me.meeshy.sdk.model.contentcard.ContentCardStats
import me.meeshy.sdk.model.contentcard.ContentCardVisual
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La carte de contenu se pose comme celle d'iOS (#21927) : 4 dp au-dessus d'elle (iOS `BubbleLinkEmbed`,
 * `MeeshySpacing.xs`), et sa légende en 14 sp, encre indigo 950 sur clair, indigo 100 sur sombre (iOS
 * `ContentLinkCardCaption`).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ContentLinkCardSpacingTest {

    @get:Rule
    val compose = createComposeRule()

    private val card = ContentCard(
        postId = "66f0c0ffee0000000000beef",
        type = PostType.POST,
        author = ContentCardAuthor(id = "u1", name = "Béa", avatarUrl = null),
        text = "Au marché",
        moodEmoji = null,
        media = null,
        stats = ContentCardStats(views = 2, likes = 0, comments = 0, bookmarks = 0, isBookmarkedByMe = false, isLikedByMe = false, isViewedByMe = null),
        createdAtIso = null,
        visual = ContentCardVisual.Media(
            ContentCardMedia(imageUrl = null, thumbHash = null, isVideo = false, durationSeconds = null, aspectRatio = 4f / 3f, maxHeightDp = 220, extraCount = 0, id = "m1"),
        ),
        ownerId = "u1",
    )

    private fun show(dark: Boolean = false) {
        compose.setContent {
            MeeshyTheme(darkTheme = dark) {
                ContentLinkCardView(card = card, onOpen = {}, modifier = Modifier.testTag(ROOT))
            }
        }
        compose.waitForIdle()
    }

    private fun captionLayout(): TextLayoutResult {
        val results = mutableListOf<TextLayoutResult>()
        compose.onNodeWithTag(TextZoneTag, useUnmergedTree = true)
            .fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(results)
        return results.single()
    }

    @Test
    fun `la carte se pose a 4 dp sous ce qui la precede`() {
        show()
        val root = compose.onNodeWithTag(ROOT, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val face = compose.onNodeWithContentDescription("Post by Béa", substring = true).fetchSemanticsNode().boundsInRoot
        val gap = with(compose.density) { (face.top - root.top).toDp().value }
        assertWithMessage("marge au-dessus de la carte, en dp").that(gap).isWithin(0.5f).of(MeeshySpacing.xs.value)
    }

    @Test
    fun `la legende se lit en 14 sp, a l'encre indigo 950 sur clair`() {
        show()
        val style = captionLayout().layoutInput.style
        assertThat(style.fontSize).isEqualTo(MeeshyFontSize.label)
        assertThat(style.color).isEqualTo(MeeshyPalette.Indigo950)
    }

    @Test
    fun `la legende se lit a l'encre indigo 100 sur sombre`() {
        show(dark = true)
        assertThat(captionLayout().layoutInput.style.color).isEqualTo(MeeshyPalette.Indigo100)
    }

    private companion object {
        const val ROOT = "carte"
    }
}
