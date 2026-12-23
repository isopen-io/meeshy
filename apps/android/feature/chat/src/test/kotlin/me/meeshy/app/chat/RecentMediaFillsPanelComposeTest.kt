package me.meeshy.app.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La Galerie remplit le panneau que le doigt agrandit (#26142, #26155), au lieu d'une hauteur fixe. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class RecentMediaFillsPanelComposeTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `les images prennent toute la hauteur de la page`() {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                Box(Modifier.width(400.dp).height(700.dp)) {
                    ComposerRecentMedia(true, Color.Blue, { _, _, _ -> }, Modifier.testTag("galerie"))
                }
            }
        }
        compose.waitForIdle()

        val bounds = compose.onNodeWithTag("galerie").getUnclippedBoundsInRoot()
        assertThat((bounds.bottom - bounds.top).value).isWithin(1f).of(700f)
    }
}
