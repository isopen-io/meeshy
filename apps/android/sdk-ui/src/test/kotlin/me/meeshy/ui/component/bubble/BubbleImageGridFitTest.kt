package me.meeshy.ui.component.bubble

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #13376 — une bulle rétrécie (gouttière de sélection, téléphone de 360 dp) réduit la grille, elle ne la rogne pas.
 * #25144 — chaque case suit le RAPPORT de sa pièce (la loi `MediaGridLayout`), jamais un carré : deux paysages côte à
 * côte sans rognage, deux portraits plus hauts, un héros et deux cases empilées. Robolectric pose 1 dp = 1 px : les
 * bords sont arrondis au pixel, d'où les tolérances d'un pixel.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BubbleImageGridFitTest {

    @get:Rule
    val compose = createComposeRule()

    private fun photos(count: Int, dimensions: List<Pair<Int, Int>?> = emptyList()) = (0 until count).map {
        BubbleImage(
            attachmentId = "a$it",
            url = "https://cdn/$it.jpg",
            alt = "photo $it",
            width = dimensions.getOrNull(it)?.first,
            height = dimensions.getOrNull(it)?.second,
        )
    }

    private fun render(containerDp: Int, images: List<BubbleImage> = photos(4)) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                Box(Modifier.width(containerDp.dp)) { BubbleImageGrid(images = images, onImageClick = null, accent = MeeshyPalette.Indigo500) }
            }
        }
        compose.waitForIdle()
    }

    private fun bounds(index: Int) = compose.onNodeWithContentDescription("photo $index").getUnclippedBoundsInRoot()

    private fun DpRect.ratio() = width.value / height.value

    @Test
    fun `a narrow bubble keeps the right column inside it, cells following their 4 by 3 ratio`() {
        render(200)
        assertThat(bounds(1).right.value).isAtMost(200.5f)
        assertThat(bounds(3).right.value).isAtMost(200.5f)
        val cell = bounds(0)
        assertThat(cell.ratio()).isWithin(0.03f).of(4f / 3f)
        assertThat(cell.width.value).isGreaterThan(cell.height.value * 1.2f)
    }

    @Test
    fun `a wide bubble keeps the 252 dp grid`() {
        render(320)
        assertThat(bounds(1).right.value).isWithin(1f).of(252f)
    }

    @Test
    fun `two landscapes sit side by side at the height of their ratio, not in squares`() {
        render(320, photos(2))
        val (first, second) = bounds(0) to bounds(1)
        assertThat(first.width.value).isWithin(1f).of(124f)
        assertThat(first.height.value).isWithin(1f).of(93f)
        assertThat(first.ratio()).isWithin(0.03f).of(4f / 3f)
        assertThat(second.top.value).isWithin(0.5f).of(first.top.value)
        assertThat(second.left.value).isWithin(1f).of(first.right.value + 4f)
        assertThat(second.right.value).isWithin(1f).of(252f)
    }

    @Test
    fun `two portraits grow taller than two landscapes, each at its own ratio`() {
        render(320, photos(2, listOf(3000 to 4000, 3000 to 4000)))
        val portrait = bounds(0)
        assertThat(portrait.ratio()).isWithin(0.03f).of(0.75f)
        assertThat(portrait.height.value).isWithin(1f).of(165f)
        assertThat(bounds(1).height.value).isWithin(0.5f).of(portrait.height.value)
    }

    @Test
    fun `three photos make a hero that follows its ratio beside two stacked cells`() {
        render(320, photos(3, listOf(3000 to 4000, null, null)))
        val (hero, top, bottom) = Triple(bounds(0), bounds(1), bounds(2))
        assertThat(hero.ratio()).isWithin(0.03f).of(0.75f)
        assertThat(hero.height.value).isWithin(1f).of(198.4f)
        assertThat(top.left.value).isWithin(1.5f).of(hero.right.value + 4f)
        assertThat(top.right.value).isWithin(1f).of(252f)
        assertThat(bottom.left.value).isWithin(0.5f).of(top.left.value)
        assertThat(top.height.value).isWithin(1f).of(97.2f)
        assertThat(bottom.top.value).isWithin(1.5f).of(top.bottom.value + 4f)
        assertThat(bottom.bottom.value).isWithin(1f).of(hero.bottom.value)
    }

    @Test
    fun `four portraits stop at half the width per row, the grid never towers`() {
        render(320, photos(4, List(4) { 1000 to 4000 }))
        assertThat(bounds(0).height.value).isWithin(1f).of(126f)
        assertThat(bounds(2).bottom.value).isWithin(1f).of(2 * 126f + 4f)
    }

    private fun renderSolo(image: BubbleImage) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                Box(Modifier.width(320.dp)) { BubbleImageGrid(images = listOf(image), onImageClick = null, accent = MeeshyPalette.Indigo500) }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a solo photo follows its own ratio, a portrait capped at 1,6 times the width`() {
        renderSolo(BubbleImage(attachmentId = "p", url = "https://cdn/p.jpg", alt = "solo", width = 1000, height = 4000))
        val box = compose.onNodeWithContentDescription("solo").getUnclippedBoundsInRoot()
        assertThat(box.height.value).isWithin(1f).of(403.2f)
    }

    @Test
    fun `a solo photo without dimensions keeps the iOS fallback height of 240`() {
        renderSolo(BubbleImage(attachmentId = "p", url = "https://cdn/p.jpg", alt = "solo"))
        val box = compose.onNodeWithContentDescription("solo").getUnclippedBoundsInRoot()
        assertThat(box.height.value).isWithin(1f).of(240f)
    }
}
