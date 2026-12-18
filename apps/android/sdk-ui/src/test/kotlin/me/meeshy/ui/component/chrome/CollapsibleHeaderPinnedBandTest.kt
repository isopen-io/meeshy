package me.meeshy.ui.component.chrome

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Person
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.chrome.CollapsibleHeaderMetrics
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La bande epinglee a sa rangee SOUS la barre, d'un bord a l'autre : le titre et les actions ne lui cedent rien, et la
 * barre repliee fait 44 dp, bande ou non (directive du 2026-12-18, #24573). Les cotes se lisent dans
 * [CollapsibleHeaderMetrics], jamais ici.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CollapsibleHeaderPinnedBandTest {

    @get:Rule
    val compose = createComposeRule()

    private val bandSlot: @Composable (reveal: Float) -> Unit = { reveal ->
        Box(Modifier.fillMaxWidth().height((CollapsibleHeaderMetrics.PINNED_BAND_HEIGHT * reveal).dp).testTag(BAND_TAG))
    }

    private fun header(scrollOffsetDp: Float, onAction: () -> Unit = {}) {
        compose.setContent {
            MeeshyTheme {
                CollapsibleHeader(
                    title = TITLE,
                    scrollOffsetDp = scrollOffsetDp,
                    modifier = Modifier.testTag(HEADER_TAG),
                    windowInsets = WindowInsets(0, 0, 0, 0),
                    pinnedBand = bandSlot,
                ) {
                    CollapsibleHeaderActionButton(icon = Icons.Filled.Person, contentDescription = ACTION, onClick = onAction)
                }
            }
        }
    }

    private fun headerBounds() = compose.onNodeWithTag(HEADER_TAG).getUnclippedBoundsInRoot()

    private fun bandBounds() = compose.onNodeWithTag(BAND_TAG).getUnclippedBoundsInRoot()

    @Test
    fun `bande revelee, le titre reste lu dans la barre et l'action s'y touche encore`() {
        var taps = 0
        header(scrollOffsetDp = -CollapsibleHeaderMetrics.PINNED_BAND_REVEAL_END, onAction = { taps++ })

        compose.onNodeWithText(TITLE).assertIsDisplayed()
        compose.onNodeWithContentDescription(ACTION).assertIsDisplayed().assertIsEnabled().performClick()

        assertThat(taps).isEqualTo(1)
    }

    @Test
    fun `bande revelee, sa rangee est sous la barre repliee de 44 dp et va d'un bord a l'autre`() {
        header(scrollOffsetDp = -CollapsibleHeaderMetrics.PINNED_BAND_REVEAL_END)

        val chrome = headerBounds()
        val band = bandBounds()
        val title = compose.onNodeWithText(TITLE).getUnclippedBoundsInRoot()

        assertThat((band.top - chrome.top).value).isWithin(PIXEL_DP).of(CollapsibleHeaderMetrics.COLLAPSED_HEIGHT)
        assertThat(band.top.value).isAtLeast(title.bottom.value)
        assertThat(band.left.value).isWithin(PIXEL_DP).of(chrome.left.value)
        assertThat(band.right.value).isWithin(PIXEL_DP).of(chrome.right.value)
    }

    @Test
    fun `bande revelee, le chrome epingle fait la barre repliee plus la rangee de la bande`() {
        header(scrollOffsetDp = -CollapsibleHeaderMetrics.PINNED_BAND_REVEAL_END)

        assertThat((bandBounds().bottom - headerBounds().top).value)
            .isWithin(PIXEL_DP)
            .of(CollapsibleHeaderMetrics.PINNED_CHROME_HEIGHT)
    }

    @Test
    fun `a mi-revelation la rangee n'a pris que la moitie de sa hauteur et la barre n'a rien cede`() {
        val halfWay = (CollapsibleHeaderMetrics.PINNED_BAND_REVEAL_START + CollapsibleHeaderMetrics.PINNED_BAND_REVEAL_END) / 2f
        header(scrollOffsetDp = -halfWay)

        val chrome = headerBounds()
        val band = bandBounds()

        assertThat((band.bottom - band.top).value).isWithin(PIXEL_DP).of(CollapsibleHeaderMetrics.PINNED_BAND_HEIGHT / 2f)
        assertThat((band.top - chrome.top).value).isWithin(PIXEL_DP).of(CollapsibleHeaderMetrics.COLLAPSED_HEIGHT)
        compose.onNodeWithText(TITLE).assertIsDisplayed()
        compose.onNodeWithContentDescription(ACTION).assertIsDisplayed().assertIsEnabled()
    }

    @Test
    fun `au repos la bande n'est pas composee et le titre tient la barre`() {
        header(scrollOffsetDp = 0f)

        compose.onNodeWithTag(BAND_TAG).assertDoesNotExist()
        compose.onNodeWithText(TITLE).assertIsDisplayed()
        compose.onNodeWithContentDescription(ACTION).assertIsDisplayed().assertIsEnabled()
    }

    private companion object {
        const val TITLE = "Chats"
        const val ACTION = "Nouvelle conversation"
        const val HEADER_TAG = "en-tete"
        const val BAND_TAG = "bande-epinglee"
        const val PIXEL_DP = 1f
    }
}
