package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** « Preparing… » se montre tant que la garde lit ses médias et part avec elle (relecture de la PR #24615, #24445). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelKeepPreparingIndicatorTest {

    @get:Rule val compose = createComposeRule()

    private fun shown() = compose.onAllNodesWithText("Preparing…").fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `the indicator shows while the keep prepares, says so to TalkBack, and leaves with it`() {
        val preparing = mutableStateOf(false)
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelKeepPreparingIndicator(preparing.value) }
            }
        }
        compose.waitForIdle()
        assertThat(shown()).isFalse()

        preparing.value = true
        compose.waitForIdle()
        assertThat(shown()).isTrue()
        assertThat(compose.onAllNodesWithContentDescription("Preparing…").fetchSemanticsNodes()).isNotEmpty()

        preparing.value = false
        compose.waitUntil(timeoutMillis = 5_000) { !shown() }
    }
}
