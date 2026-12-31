package me.meeshy.app.stories

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La carte du lecteur gagne le plein écran sur un ressort qui dépasse sa cible : son rayon passe sous zéro pendant une
 * trentaine d'images, et Compose lève sur un rayon négatif (« Corner size in Px can't be negative »). Le test déroule
 * l'animation image par image, comme le téléphone.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xhdpi")
class StoryReaderSceneCardSpringTest {

    @get:Rule
    val compose = createComposeRule()

    private var chromeVisible by mutableStateOf(true)

    private fun sceneWidth(): Float = compose.onNodeWithTag(SCENE).getBoundsInRoot().let { (it.right - it.left).value }

    private fun play(frames: Int) = repeat(frames) { compose.mainClock.advanceTimeByFrame() }

    private fun showChrome(visible: Boolean) = compose.runOnUiThread {
        chromeVisible = visible
        Snapshot.sendApplyNotifications()
    }

    @Test
    fun `masquer les actions mene la carte au plein ecran sans jamais demander un rayon negatif`() {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalReduceMotion provides false) {
                    StoryReaderSceneCard(state = StoryReaderCardState(chromeVisible = chromeVisible), floor = {}) {
                        Box(Modifier.fillMaxSize().testTag(SCENE))
                    }
                }
            }
        }
        play(2)
        val carded = sceneWidth()

        showChrome(false)
        play(SETTLED_FRAMES)

        assertThat(carded).isLessThan(FULL_WIDTH - 1f)
        assertThat(sceneWidth()).isWithin(1f).of(FULL_WIDTH)
    }

    @Test
    fun `montrer de nouveau les actions pendant l'animation rend la carte arrondie sans lever`() {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalReduceMotion provides false) {
                    StoryReaderSceneCard(state = StoryReaderCardState(chromeVisible = chromeVisible), floor = {}) {
                        Box(Modifier.fillMaxSize().testTag(SCENE))
                    }
                }
            }
        }
        play(2)
        val carded = sceneWidth()

        showChrome(false)
        play(OVERSHOOT_FRAMES)
        showChrome(true)
        play(SETTLED_FRAMES)

        assertThat(sceneWidth()).isWithin(1f).of(carded)
    }

    private companion object {
        const val SCENE = "scene"
        const val FULL_WIDTH = 360f

        /** Le dépassement est au plus fort vers 300 ms : une image vaut 16 ms. */
        const val OVERSHOOT_FRAMES = 20
        const val SETTLED_FRAMES = 90
    }
}
