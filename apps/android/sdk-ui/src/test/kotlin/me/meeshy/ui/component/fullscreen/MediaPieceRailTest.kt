package me.meeshy.ui.component.fullscreen

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.piece.MediaPieceAction
import me.meeshy.sdk.model.piece.MediaPieceActionLaw
import me.meeshy.sdk.model.piece.MediaPieceOffers
import me.meeshy.ui.R
import me.meeshy.ui.component.viewer.ImageViewerMenuHost
import me.meeshy.ui.component.viewer.ImageViewerMoreButton
import me.meeshy.ui.component.viewer.rememberImageViewerMenu
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Le rail et le menu ⋯ d'un plein écran disent les mêmes mots, dans l'ordre de la loi (#25206). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MediaPieceRailTest {

    @get:Rule
    val compose = createComposeRule()

    private val everything = MediaPieceOffers(
        react = true, reply = true, forward = true, imager = true, save = true, keepInKernel = true, postIt = true, share = true,
    )

    private fun text(resource: Int): String = ApplicationProvider.getApplicationContext<Context>().getString(resource)

    private fun word(action: MediaPieceAction): String = text(action.labelRes)

    @Test
    fun `le rail pose une action par verdict, de haut en bas dans l'ordre de la loi`() {
        val actions = MediaPieceActionLaw.actions(everything)
        compose.setContent { MeeshyTheme { MediaPieceRail(actions, onAction = {}) } }
        compose.waitForIdle()

        val tops = actions.map { compose.onNodeWithContentDescription(word(it)).getUnclippedBoundsInRoot().top }

        assertThat(actions).hasSize(7)
        assertThat(tops).isInStrictOrder()
    }

    @Test
    fun `chaque ligne du menu du plein ecran porte le mot du rail et rend la meme action`() {
        val received = mutableListOf<MediaPieceAction>()
        val entries = MediaPieceActionLaw.overflow(everything.copy(forward = false))
        compose.setContent {
            MeeshyTheme {
                Box(Modifier.fillMaxSize()) {
                    val menu = rememberImageViewerMenu()
                    ImageViewerMoreButton(menu, isBusy = false)
                    ImageViewerMenuHost(menu, entries) { received += it }
                }
            }
        }

        entries.forEach { entry ->
            compose.onNodeWithContentDescription(text(R.string.viewer_more)).performClick()
            compose.waitForIdle()
            compose.onNodeWithText(word(entry)).performClick()
            compose.waitForIdle()
        }

        assertThat(entries).containsExactly(
            MediaPieceAction.SAVE, MediaPieceAction.KEEP_IN_KERNEL, MediaPieceAction.IMAGER, MediaPieceAction.SHARE,
        ).inOrder()
        assertThat(received).isEqualTo(entries)
    }

    @Test
    fun `un enregistrement en cours se dit et ne repart pas`() {
        val received = mutableListOf<MediaPieceAction>()
        compose.setContent {
            MeeshyTheme { MediaPieceRail(listOf(MediaPieceAction.SAVE), received::add, state = MediaPieceRailState(isBusy = true)) }
        }

        compose.onNodeWithContentDescription(text(R.string.viewer_saving)).performClick()

        assertThat(received).isEmpty()
    }

    @Test
    fun `dans une fenetre basse le rail tient dans sa hauteur et sa derniere action s'atteint en defilant`() {
        val received = mutableListOf<MediaPieceAction>()
        val actions = MediaPieceActionLaw.actions(everything)
        compose.setContent {
            MeeshyTheme { Box(Modifier.height(200.dp)) { MediaPieceRail(actions, received::add, Modifier.testTag("rail")) } }
        }

        compose.onNodeWithContentDescription(word(actions.last())).performScrollTo().performClick()

        assertThat(received).containsExactly(MediaPieceAction.POST_IT)
        assertThat(compose.onNodeWithTag("rail").getUnclippedBoundsInRoot().height).isAtMost(200.dp)
    }
}
