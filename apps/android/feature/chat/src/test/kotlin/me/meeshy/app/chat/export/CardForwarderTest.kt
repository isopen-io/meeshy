package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** « Transféré par @pseudo · date » (#26305) : facultative, éteinte par défaut, posée dans la marge basse sans rien déplacer. */
class CardForwarderTest {

    private val line = "Transféré par @awa · 24 décembre 2026"
    private val measure: CardMeasure = { text, font -> text.length * font.size * 0.5 }

    private fun input(line: String? = this.line, aspect: CardAspect = CardAspect.AUTO) = CardInput(
        quoted = null, reply = CardPart("Jacques", "Chez Lina !"), template = CardTemplates.defaultId, handle = "awa", aspect = aspect, forwardedBy = line,
    )

    private fun plain(input: CardInput) = CardDecorator(input).decorated(CardLayoutEngine.layout(input, measure))

    private fun signed(input: CardInput) = CardForwarder(input, measure).signed(plain(input))

    private fun signature(layout: CardLayout) = layout.ops.last() as CardOp.Text

    @Test
    fun `the line is off by default and only offered to someone with a handle`() {
        assertThat(CardFormat.initial.showForwarder).isFalse()
        assertThat(CardFormat.initial.serialized).doesNotContain("showForwarder")
        assertThat(CardFormat.initial.elementToggles(hasConversationTitle = false)).doesNotContain(CardToggle.SHOW_FORWARDER)
        assertThat(CardFormat.initial.elementToggles(hasConversationTitle = false, hasForwarder = true)).contains(CardToggle.SHOW_FORWARDER)
    }

    @Test
    fun `a mention never doubles the at sign and needs a handle`() {
        assertThat(CardForwarder.mention("awa")).isEqualTo("\u2068@awa\u2069")
        assertThat(CardForwarder.mention("@awa")).isEqualTo("\u2068@awa\u2069")
        assertThat(CardForwarder.mention(" ")).isNull()
        assertThat(CardForwarder.mention(null)).isNull()
    }

    @Test
    fun `without the line the card is untouched`() {
        assertThat(signed(input(line = null))).isEqualTo(plain(input(line = null)))
        assertThat(signed(input(line = " ")).ops).isEqualTo(plain(input(line = null)).ops)
    }

    @Test
    fun `the line sits in the bottom margin of every format and moves nothing`() {
        CardAspect.entries.forEach { aspect ->
            val before = plain(input(line = null, aspect = aspect))
            val after = signed(input(aspect = aspect))
            assertThat(after.ops.dropLast(1)).isEqualTo(before.ops)
            assertThat(after.height).isEqualTo(before.height)
            assertThat(after.watermark).isEqualTo(before.watermark)
            val text = signature(after)
            assertThat(text.text).isEqualTo(line)
            assertThat(text.align).isEqualTo(CardAlignment.CENTER)
            assertThat(text.y - 26).isGreaterThan(after.height - CardCanvas(aspect, verticalHeader = false, unbounded = false).padY)
            assertThat(text.y).isLessThan(after.height - CardDecorator.BORDER_INSET)
        }
    }

    @Test
    fun `a long handle is cut to the card`() {
        val text = signature(signed(input(line = "Transféré par @" + "a".repeat(200)))).text
        assertThat(text).endsWith("…")
        assertThat(measure(text, CardForwarder.FONT)).isLessThan(CardLayout.CARD_WIDTH)
    }

    @Test
    fun `the clock of a sound in the backdrop keeps its side`() {
        val layout = plain(input())
        val clock = CardOp.Text("0:12", 984.0, layout.height - 60, CardForwarder.FONT, CardColor.hex("#FFFFFF"), CardAlignment.RIGHT, CardTextDirection.LTR)
        val live = CardOp.Live(0.0, 0.0, layout.width, layout.height) { listOf(clock) }
        assertThat(signature(CardForwarder(input(), measure).signed(layout.copy(backdrop = listOf(live)))).align).isEqualTo(CardAlignment.LEFT)
    }
}
