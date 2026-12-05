package me.meeshy.app.feed

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.assertIsDisplayed
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.feed.FeedOverlayAppearance
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Les deux halos du Flux : 6-10 % d'opacité, immobiles sous « Réduire les animations ». */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FeedAmbientHalosTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `les halos restent entre 6 et 10 pour cent dans les deux themes`() {
        listOf(true, false).forEach { dark ->
            FeedOverlayAppearance.halos(dark).forEach { assertThat(it.alpha).isIn(com.google.common.collect.Range.closed(0.06f, 0.10f)) }
        }
    }

    @Test
    fun `sous reduire les animations les halos se composent sans derive`() {
        compose.setContent { MeeshyTheme { Box { FeedAmbientHalos(isDark = true, reduceMotion = true) } } }
        compose.waitForIdle()
        compose.onRoot().assertIsDisplayed()
        assertThat(FeedOverlayAppearance.drift(0, 1f, reduceMotion = true)).isEqualTo(0f to 0f)
    }

    /**
     * #21922 — la dérive des halos bouge à chaque image : elle se lit au PLACEMENT, jamais pendant la composition, sinon
     * l'hôte se recompose soixante fois par seconde pendant tout le défilement du fil.
     */
    @Test
    fun `la derive deplace le halo sans recomposer son hote`() {
        val phase = mutableFloatStateOf(0f)
        val halo = FeedOverlayAppearance.halos(isDark = false).first()
        var compositions = 0
        compose.setContent {
            compositions++
            Box(Modifier.size(600.dp)) {
                Box(Modifier.haloDrift(halo, index = 0, phase = { phase.floatValue }, reduceMotion = false).size(10.dp).testTag("halo"))
            }
        }
        val before = compose.onNodeWithTag("halo").getUnclippedBoundsInRoot().left

        phase.floatValue = 1f
        compose.waitForIdle()

        val after = compose.onNodeWithTag("halo").getUnclippedBoundsInRoot().left
        assertThat(after).isNotEqualTo(before)
        assertThat(compositions).isEqualTo(1)
    }
}
