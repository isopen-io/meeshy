package me.meeshy.ui.component.kit

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.runBlocking
import me.meeshy.ui.accessibility.LocalReduceMotion
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * K04 offert aux écrans (#24430) : l'estompe d'une rangée qui défile ne s'ouvre que du côté où il reste à défiler —
 * jamais au bord atteint, jamais quand tout tient — pour une rangée simple (`horizontalScroll`) comme pour une `LazyRow`.
 * Sous « Réduire les animations », elle se pose sans s'animer, ce qui rend ses valeurs lisibles d'une image à l'autre.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyScrollFadeTest {

    @get:Rule
    val compose = createComposeRule()

    private fun showRow(cells: Int, direction: LayoutDirection = LayoutDirection.Ltr): Pair<ScrollState, MeeshyScrollFade> {
        lateinit var scroll: ScrollState
        lateinit var fade: MeeshyScrollFade
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true, LocalLayoutDirection provides direction) {
                scroll = rememberScrollState()
                fade = rememberMeeshyScrollFade(scroll)
                Row(Modifier.width(ROW_WIDTH).meeshyScrollFade(fade).horizontalScroll(scroll)) {
                    repeat(cells) { Box(Modifier.size(CELL)) }
                }
            }
        }
        compose.waitForIdle()
        return scroll to fade
    }

    private fun sides(fade: MeeshyScrollFade): Pair<Float, Float> = fade.fades.start.value to fade.fades.end.value

    @Test
    fun `a row that holds everything has no fade at all`() {
        val (_, fade) = showRow(cells = 2)
        assertThat(sides(fade)).isEqualTo(0f to 0f)
    }

    @Test
    fun `at rest only the end fades, its first cell stays whole`() {
        val (_, fade) = showRow(cells = 12)
        assertThat(sides(fade)).isEqualTo(0f to 1f)
    }

    @Test
    fun `scrolled to its end, only the start fades`() {
        val (scroll, fade) = showRow(cells = 12)
        compose.runOnIdle { runBlocking { scroll.scrollTo(scroll.maxValue) } }
        compose.waitForIdle()
        assertThat(sides(fade)).isEqualTo(1f to 0f)
    }

    @Test
    fun `scrolled halfway, both sides fade`() {
        val (scroll, fade) = showRow(cells = 12)
        compose.runOnIdle { runBlocking { scroll.scrollTo(scroll.maxValue / 2) } }
        compose.waitForIdle()
        assertThat(sides(fade)).isEqualTo(1f to 1f)
    }

    @Test
    fun `in a right-to-left layout the logical start is still the side read first`() {
        val (_, fade) = showRow(cells = 12, direction = LayoutDirection.Rtl)
        assertThat(sides(fade)).isEqualTo(0f to 1f)
    }

    @Test
    fun `a lazy row fades the same way`() {
        lateinit var list: LazyListState
        lateinit var fade: MeeshyScrollFade
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                list = rememberLazyListState()
                fade = rememberMeeshyScrollFade(list)
                LazyRow(Modifier.width(ROW_WIDTH).meeshyScrollFade(fade), state = list) {
                    items((1..12).toList()) { Box(Modifier.size(CELL)) }
                }
            }
        }
        compose.waitForIdle()
        assertThat(sides(fade)).isEqualTo(0f to 1f)

        compose.runOnIdle { runBlocking { list.scrollToItem(11) } }
        compose.waitForIdle()
        assertThat(sides(fade)).isEqualTo(1f to 0f)
    }

    private companion object {
        val ROW_WIDTH = 200.dp
        val CELL = 48.dp
    }
}
