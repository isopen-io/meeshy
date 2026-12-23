package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.imagine.CardBox
import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.sdk.model.imagine.CardPixels
import org.junit.Test

/** #18807 — le mode cadrage : où se pose le doigt, ce que chaque geste et chaque action du lecteur d'écran en font. */
class CardFramingRuleTest {

    private val measure: CardMeasure = { text, font -> text.length * font.size * 0.5 }
    private val pixels = CardPixels(1600.0, 900.0)
    private val frame = CardBox(0.0, 0.0, 400.0, 400.0)

    private fun layout(place: CardMediaPlace = CardMediaPlace.ABOVE, tilt: CardTilt = CardTilt.NONE) = CardLayoutEngine.layout(
        CardInput(
            quoted = null, reply = CardPart("Awa", "Bonjour"), template = CardTemplates.defaultId, handle = "moi", mediaPlace = place, tilt = tilt,
            media = listOf(CardMedia("a", CardMediaKind.IMAGE, "https://cdn.test/a.jpg", aspect = 1.5)),
        ),
        measure,
    )

    @Test
    fun `every visual painted has its frame, tilted with the card`() {
        val straight = layout().pictureFrames().single()
        val tilted = layout(tilt = CardTilt.LEFT).pictureFrames().single()

        assertThat(straight.mediaId).isEqualTo("a")
        assertThat(straight.box.width).isGreaterThan(0.0)
        assertThat(straight.rotation).isEqualTo(0.0)
        assertThat(tilted.rotation).isEqualTo(CardTilt.LEFT.radians)
        assertThat(tilted.box).isEqualTo(straight.box)
    }

    @Test
    fun `a visual behind the card is framed on the whole card`() {
        val layout = layout(CardMediaPlace.BACKDROP)
        val behind = layout.pictureFrames().single()

        assertThat(behind.isBackdrop).isTrue()
        assertThat(behind.box).isEqualTo(CardBox(0.0, 0.0, layout.width, layout.height))
    }

    @Test
    fun `the picture follows the finger, then stops at its edge`() {
        val inside = CardFramingRule.followed(CardFraming.CENTERED, 50.0, 0.0, 1.0, pixels, frame)
        val beyond = CardFramingRule.followed(CardFraming.CENTERED, 5_000.0, 0.0, 1.0, pixels, frame)

        assertThat(inside.framing.focusX).isLessThan(0.5)
        assertThat(inside.hitEdge).isFalse()
        assertThat(beyond.hitEdge).isTrue()
    }

    @Test
    fun `a pinch zooms around the middle of the frame, within its bounds`() {
        assertThat(CardFramingRule.followed(CardFraming.CENTERED, 0.0, 0.0, 2.0, pixels, frame).framing.zoom).isEqualTo(2.0)
        assertThat(CardFramingRule.followed(CardFraming.CENTERED, 0.0, 0.0, 99.0, pixels, frame).framing.zoom).isEqualTo(CardFraming.MAX_ZOOM)
    }

    @Test
    fun `the slider sets the zoom and keeps the point looked at`() {
        val aimed = CardFraming(2.0, 0.4, 0.5)
        val zoomed = CardFramingRule.zoomedTo(aimed, 3.0, pixels, frame)

        assertThat(zoomed.zoom).isWithin(1e-6).of(3.0)
        assertThat(zoomed.focusX).isWithin(1e-6).of(0.4)
    }

    @Test
    fun `each screen reader action moves the picture its own way`() {
        fun after(action: CardFramingAction) = CardFramingRule.acted(action, CardFraming(2.0, 0.5, 0.5), pixels, frame).framing

        assertThat(after(CardFramingAction.ZOOM_IN).zoom).isEqualTo(2.5)
        assertThat(after(CardFramingAction.ZOOM_OUT).zoom).isEqualTo(1.6)
        assertThat(after(CardFramingAction.SHOW_TOP).focusY).isLessThan(0.5)
        assertThat(after(CardFramingAction.SHOW_BOTTOM).focusY).isGreaterThan(0.5)
        assertThat(after(CardFramingAction.SHOW_LEFT).focusX).isLessThan(0.5)
        assertThat(after(CardFramingAction.SHOW_RIGHT).focusX).isGreaterThan(0.5)
        assertThat(after(CardFramingAction.RECENTER)).isEqualTo(CardFraming.CENTERED)
    }

    @Test
    fun `the finger takes the visual on top, never the card behind it nor a sticker that is not framed`() {
        val frames = listOf(
            CardPictureFrame("behind", CardBox(0.0, 0.0, 1000.0, 1000.0), 0.0, isBackdrop = true),
            CardPictureFrame("front", CardBox(100.0, 100.0, 200.0, 200.0), 0.0),
            CardPictureFrame("sticker", CardBox(600.0, 600.0, 200.0, 200.0), 0.0),
        )

        assertThat(frames.under(150.0, 150.0, listOf("behind", "front"))?.mediaId).isEqualTo("front")
        assertThat(frames.under(700.0, 700.0, listOf("front"))).isNull()
        assertThat(frames.under(20.0, 20.0, listOf("behind", "front"))?.mediaId).isEqualTo("behind")
        assertThat(frames.under(2_000.0, 20.0, listOf("behind", "front"))).isNull()
    }

    @Test
    fun `on a tilted card the gesture is read along the picture`() {
        val quarter = CardPictureFrame("a", CardBox(400.0, 480.0, 200.0, 40.0), 0.0, rotation = Math.PI / 2, pivotX = 500.0, pivotY = 500.0)

        assertThat(listOf(quarter).under(500.0, 410.0, listOf("a"))?.mediaId).isEqualTo("a")
        assertThat(listOf(quarter).under(410.0, 500.0, listOf("a"))).isNull()
        val (along, across) = quarter.unrotated(0.0, 10.0)
        assertThat(along).isWithin(1e-9).of(10.0)
        assertThat(across).isWithin(1e-9).of(0.0)
    }

    @Test
    fun `a new framing moves only its picture, the layout stays`() {
        val aimed = CardFraming(2.0, 0.3, 0.6)
        listOf(layout(tilt = CardTilt.LEFT), layout(CardMediaPlace.BACKDROP), layout()).forEach { before ->
            val after = before.reframed(mapOf("a" to aimed))
            val back = after.reframed(emptyMap())

            assertThat(back).isEqualTo(before)
            assertThat(after).isNotEqualTo(before)
            assertThat(after.pictureFrames()).isEqualTo(before.pictureFrames())
        }
    }
}
