package me.meeshy.ui.component.viewer

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import me.meeshy.sdk.model.GalleryAttribution
import me.meeshy.sdk.model.GalleryPage
import me.meeshy.sdk.model.GalleryPageKind
import me.meeshy.sdk.model.SocialMediaGallery
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #21760 — le glissement du plein écran suit la loi d'iOS : 60 %, et la page active ne change qu'une fois posée. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyMediaViewerSwipeTest {

    @get:Rule
    val compose = createComposeRule()

    private fun scene(id: String) = GalleryPage(
        id = id, kind = GalleryPageKind.SCENE, url = null, thumbnailUrl = null, caption = null, alt = null,
        attribution = GalleryAttribution(name = null, avatarUrl = null, createdAtIso = null),
        postMediaId = null,
    )

    private fun showViewer() {
        compose.setContent {
            MeeshyTheme {
                MediaViewerContent(
                    gallery = SocialMediaGallery(listOf(scene("a"), scene("b"), scene("c"))),
                    initialIndex = 0,
                    accent = MeeshyPalette.White,
                    onDismiss = {},
                    scenePage = { page, isActive ->
                        Box(Modifier.fillMaxSize().testTag("${page.id}-${if (isActive) "active" else "idle"}"))
                    },
                )
            }
        }
    }

    private fun slowSwipeLeft(fraction: Float) {
        compose.onRoot().performTouchInput {
            swipe(start = Offset(width * 0.9f, centerY), end = Offset(width * (0.9f - fraction), centerY), durationMillis = 1500)
        }
        compose.waitForIdle()
    }

    @Test
    fun `un glissement lent relache a cinquante-cinq pour cent revient sur la page`() {
        showViewer()
        slowSwipeLeft(0.55f)
        compose.onNodeWithTag("a-active").assertExists()
        compose.onNodeWithTag("b-active").assertDoesNotExist()
    }

    @Test
    fun `un glissement lent relache a soixante-dix pour cent passe a la suivante`() {
        showViewer()
        slowSwipeLeft(0.7f)
        compose.onNodeWithTag("b-active").assertExists()
        compose.onNodeWithTag("a-active").assertDoesNotExist()
    }

    @Test
    fun `un balayage franc passe meme court`() {
        showViewer()
        compose.onRoot().performTouchInput {
            swipe(start = Offset(width * 0.9f, centerY), end = Offset(width * 0.7f, centerY), durationMillis = 60)
        }
        compose.waitForIdle()
        compose.onNodeWithTag("b-active").assertExists()
    }

    @Test
    fun `sous le doigt la page active ne change pas`() {
        showViewer()
        compose.onRoot().performTouchInput {
            down(Offset(width * 0.9f, centerY))
            repeat(20) { moveBy(Offset(-width * 0.035f, 0f)) }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("a-active").assertExists()
        compose.onNodeWithTag("b-active").assertDoesNotExist()
        compose.onRoot().performTouchInput { up() }
    }
}
