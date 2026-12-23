package me.meeshy.app.chat.export

import android.graphics.Bitmap
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.imagine.CardBox
import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #14537 — l'invite « Touchez une partie de la carte » se pose SOUS la carte, dans une place qui lui est gardée : elle ne
 * recouvre jamais le pied de la carte (la dernière ligne, la signature, le filigrane), et son départ ne fait pas sauter
 * la carte.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h640dp")
class CardExportStageTest {

    @get:Rule
    val compose = createComposeRule()

    private fun image(height: Double) = CardImage(Bitmap.createBitmap(108, (height / 10).toInt(), Bitmap.Config.ARGB_8888), 1080.0, height, emptyList(), false)

    private fun stage(hint: Boolean, height: Double = 1350.0): MutableState<Boolean> {
        val shown = mutableStateOf(hint)
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                Box(Modifier.size(360.dp, 420.dp)) {
                    CardExportStage(image(height), failed = false, hint = shown.value, focus = null, onPick = {})
                }
            }
        }
        compose.waitForIdle()
        return shown
    }

    @Test
    fun `the hint sits below the card, never over its foot`() {
        stage(hint = true)

        val card = compose.onNodeWithTag(CardExportStage.CARD_TAG).getUnclippedBoundsInRoot()
        val hint = compose.onNodeWithTag(CardExportStage.HINT_TAG).getUnclippedBoundsInRoot()

        assertThat(hint.top).isAtLeast(card.bottom)
        assertThat(hint.bottom).isAtMost(420.dp)
    }

    @Test
    fun `a card taller than the stage still leaves the hint its place`() {
        stage(hint = true, height = 1920.0)

        val card = compose.onNodeWithTag(CardExportStage.CARD_TAG).getUnclippedBoundsInRoot()
        val hint = compose.onNodeWithTag(CardExportStage.HINT_TAG).getUnclippedBoundsInRoot()

        assertThat(hint.top).isAtLeast(card.bottom)
    }

    @Test
    fun `the card keeps its size when the hint leaves`() {
        val shown = stage(hint = true)
        val withHint = compose.onNodeWithTag(CardExportStage.CARD_TAG).getUnclippedBoundsInRoot()
        shown.value = false
        compose.waitForIdle()
        val without = compose.onNodeWithTag(CardExportStage.CARD_TAG).getUnclippedBoundsInRoot()

        assertThat(without.height).isEqualTo(withHint.height)
        compose.onNodeWithTag(CardExportStage.HINT_TAG).assertDoesNotExist()
    }

    private val photo = CardPictureFrame("p1", CardBox(108.0, 135.0, 540.0, 540.0), radius = 0.0, rotation = 0.0, pivotX = 378.0, pivotY = 405.0)
    private val regions = listOf(
        CardRegion(CardPartId.MEDIA, 108.0, 135.0, 540.0, 540.0),
        CardRegion(CardPartId.REPLY, 108.0, 810.0, 864.0, 270.0),
    )

    private fun framing(moves: MutableList<Pair<Double, Double>>, actions: MutableList<CardFramingAction>) = StageFraming(
        frames = listOf(photo), framable = listOf("p1"), selected = "p1", framingOf = { CardFraming.CENTERED }, onSelect = {},
        onMove = { _, dx, dy, _ -> moves += dx to dy; false }, onAction = { _, action -> actions += action }, onEdge = {},
    )

    private fun framed(framing: StageFraming?, direction: LayoutDirection = LayoutDirection.Ltr, onPick: (CardPartId) -> Unit = {}) {
        val card = CardImage(Bitmap.createBitmap(108, 135, Bitmap.Config.ARGB_8888), 1080.0, 1350.0, regions, false)
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalLayoutDirection provides direction) {
                    Box(Modifier.size(360.dp, 420.dp)) {
                        CardExportStage(card, failed = false, hint = false, focus = null, onPick = onPick, framing = framing)
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun text(id: Int): String = ApplicationProvider.getApplicationContext<android.content.Context>().getString(id)

    @Test
    fun `in framing mode the photo answers to its framing, and the other parts keep their touch`() {
        val picked = mutableListOf<CardPartId>()
        framed(framing(mutableListOf(), mutableListOf()), onPick = { picked += it })

        compose.onNodeWithContentDescription(text(R.string.export_card_crop_photo)).assertExists()
        compose.onNodeWithContentDescription(text(R.string.export_card_part_media)).assertDoesNotExist()
        compose.onNodeWithContentDescription(text(R.string.export_card_part_reply)).performClick()

        assertThat(picked).containsExactly(CardPartId.REPLY)
    }

    @Test
    fun `dragging the photo moves it in card pixels`() {
        val moves = mutableListOf<Pair<Double, Double>>()
        framed(framing(moves, mutableListOf()))

        compose.onNodeWithTag(CardExportStage.CARD_TAG).performTouchInput {
            down(Offset(width * 0.35f, height * 0.3f))
            moveBy(Offset(width * 0.2f, 0f))
            up()
        }

        assertThat(moves.sumOf { it.first }).isWithin(20.0).of(216.0)
        assertThat(moves.sumOf { it.second }).isWithin(1.0).of(0.0)
    }

    @Test
    fun `a double tap on the photo recentres it`() {
        val actions = mutableListOf<CardFramingAction>()
        framed(framing(mutableListOf(), actions))

        compose.onNodeWithTag(CardExportStage.CARD_TAG).performTouchInput { doubleClick(Offset(width * 0.35f, height * 0.3f)) }

        assertThat(actions).containsExactly(CardFramingAction.RECENTER)
    }

    @Test
    fun `the zones sit over what the card paints when the app reads right to left`() {
        framed(framing = null, direction = LayoutDirection.Rtl)

        val card = compose.onNodeWithTag(CardExportStage.CARD_TAG).getUnclippedBoundsInRoot()
        val media = compose.onNodeWithContentDescription(text(R.string.export_card_part_media)).getUnclippedBoundsInRoot()

        assertThat((media.left - card.left).value).isLessThan((card.right - media.right).value)
    }
}
