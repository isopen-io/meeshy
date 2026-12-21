package me.meeshy.app.chat

import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.link.LinkMetadata
import me.meeshy.sdk.link.LinkPreviewState
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * L'aperçu d'un lien générique dans la bulle se pose comme celui d'iOS (`LinkPreviewCard.populatedCard`, #21927) :
 * HORIZONTAL — barre d'accent de 3, texte, vignette 72 × 72 à DROITE —, 64 dp de hauteur au moins, posé à 4 dp
 * sous le texte (`BubbleLinkEmbed`, `MeeshySpacing.xs`).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LinkPreviewCardLayoutTest {

    @get:Rule
    val compose = createComposeRule()

    private fun show(imageUrl: String? = "https://example.org/og.jpg") {
        compose.setContent {
            MeeshyTheme {
                LinkPreviewCard(
                    state = LinkPreviewState.Card(
                        LinkMetadata(id = "https://example.org/a", title = "Un titre", description = "Une description", imageUrl = imageUrl, siteName = "Example"),
                    ),
                    isOutgoing = false,
                    accentColor = MeeshyPalette.Indigo500,
                    onOpenUrl = {},
                    inBubble = true,
                    modifier = Modifier.testTag(ROOT),
                )
            }
        }
        compose.waitForIdle()
    }

    private fun bounds(tag: String) = compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
    private fun Float.asDp(): Dp = with(compose.density) { toDp() }

    @Test
    fun `la vignette de 72 dp se pose a droite du titre`() {
        show()
        val thumb = bounds(LinkThumbnailTag)
        val title = compose.onNodeWithText("Un titre", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertWithMessage("largeur de la vignette").that(thumb.width.asDp().value).isWithin(0.5f).of(72f)
        assertWithMessage("hauteur de la vignette").that(thumb.height.asDp().value).isWithin(0.5f).of(72f)
        assertWithMessage("la vignette est à droite du titre").that(thumb.left).isAtLeast(title.right)
        assertWithMessage("le titre n'est pas sous la vignette").that(title.top).isLessThan(thumb.bottom)
    }

    @Test
    fun `sans image, la carte garde 64 dp de hauteur et se pose a 4 dp sous le texte`() {
        show(imageUrl = null)
        val root = bounds(ROOT)
        val card = bounds(LinkCardTag)
        assertWithMessage("marge au-dessus").that((card.top - root.top).asDp().value).isWithin(0.5f).of(4f)
        assertWithMessage("hauteur plancher").that(card.height.asDp()).isAtLeast(64.dp)
    }

    private companion object {
        const val ROOT = "apercu"
    }
}
