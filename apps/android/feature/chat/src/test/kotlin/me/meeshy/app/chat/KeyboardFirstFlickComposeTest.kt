package me.meeshy.app.chat

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeWithVelocity
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Le vrai geste sur un fil inversé (#26167) : le sens et la vitesse du lâcher, en dp sur un écran dense. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xhdpi")
class KeyboardFirstFlickComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private val scroll = ThreadChromeScroll()

    private fun thread() {
        compose.setContent {
            val list = rememberLazyListState(initialFirstVisibleItemIndex = 100)
            LazyColumn(
                state = list,
                reverseLayout = true,
                modifier = Modifier.fillMaxSize().testTag("fil")
                    .nestedScroll(rememberKeyboardFirstScrollConnection(list, scroll)),
            ) { items(400) { Box(Modifier.fillMaxWidth().height(60.dp)) } }
        }
        compose.waitForIdle()
        compose.runOnIdle { scroll.keyboardOpen = true }
    }

    private fun flick(down: Boolean, dpPerSecond: Float) {
        compose.onNodeWithTag("fil").performTouchInput {
            val high = Offset(centerX, height * 0.3f)
            val low = Offset(centerX, height * 0.7f)
            swipeWithVelocity(if (down) high else low, if (down) low else high, dpPerSecond * density, durationMillis = 400)
        }
        compose.waitForIdle()
    }

    @Test
    fun `tirer le fil vers le bas a vitesse normale laisse le clavier ouvert`() {
        thread()
        flick(down = true, dpPerSecond = 1_600f)
        assertThat(scroll.keyboardOpen).isTrue()
    }

    @Test
    fun `lancer fort le fil vers le bas ferme le clavier`() {
        thread()
        flick(down = true, dpPerSecond = 4_000f)
        assertThat(scroll.keyboardOpen).isFalse()
    }

    @Test
    fun `lancer fort le fil vers le haut laisse le clavier ouvert`() {
        thread()
        flick(down = false, dpPerSecond = 4_000f)
        assertThat(scroll.keyboardOpen).isTrue()
    }
}
