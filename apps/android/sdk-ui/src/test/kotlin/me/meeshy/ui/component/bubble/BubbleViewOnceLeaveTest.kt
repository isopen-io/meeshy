package me.meeshy.ui.component.bubble

import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26446 — un texte à vue unique révélé se consomme quand on quitte l'app, jamais quand l'activité se recrée. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class BubbleViewOnceLeaveTest {

    @get:Rule
    val compose = createComposeRule()

    private val consumed = mutableListOf<String>()
    private var recreating = false
    private val owner = object : LifecycleOwner {
        val registry = LifecycleRegistry(this)
        override val lifecycle: Lifecycle get() = registry
    }

    private fun revealed(): StateRestorationTester {
        compose.runOnUiThread { owner.registry.currentState = Lifecycle.State.RESUMED }
        val restoration = StateRestorationTester(compose)
        restoration.setContent {
            CompositionLocalProvider(LocalLifecycleOwner provides owner, LocalViewOnceConsumer provides ViewOnceConsumer { consumed += it }) {
                MeeshyTheme {
                    BubbleBlurReveal("m1", BubbleBlurRevealSpec(isViewOnce = true), isChangingConfigurations = { recreating }) { Text("secret") }
                }
            }
        }
        compose.onNodeWithContentDescription(REVEAL).performClick()
        compose.waitForIdle()
        return restoration
    }

    private fun stop() {
        compose.runOnUiThread { owner.registry.currentState = Lifecycle.State.CREATED }
        compose.waitForIdle()
    }

    @Test
    fun `going to the background consumes the revealed text once and closes it`() {
        revealed()
        stop()

        assertThat(consumed).containsExactly("m1")
        compose.onNodeWithText("secret").assertDoesNotExist()
    }

    @Test
    fun `a recreated activity neither consumes nor closes the reading`() {
        val restoration = revealed()
        recreating = true
        stop()
        restoration.emulateSavedInstanceStateRestore()

        assertThat(consumed).isEmpty()
        compose.onNodeWithText("secret").assertIsDisplayed()
    }

    private companion object {
        const val REVEAL = "Reveal hidden message"
    }
}
