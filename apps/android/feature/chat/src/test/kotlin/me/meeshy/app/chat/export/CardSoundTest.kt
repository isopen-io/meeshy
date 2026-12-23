package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.AudioTranscriptCue
import me.meeshy.sdk.model.imagine.CardClipWindow
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.sdk.model.imagine.ImagerTranscript
import org.junit.Test

/** #26088 § 9 — un son sur la carte : ses quatre lecteurs, sa transcription, son minuteur, et sa place. */
class CardSoundTest {

    private val measure: CardMeasure = { text, font -> text.length * font.size * 0.5 }
    private val cues = listOf(
        AudioTranscriptCue(0, "Bonjour à tous", 0.0, 2.0),
        AudioTranscriptCue(1, "la réunion est déplacée à demain matin", 2.0, 5.0),
        AudioTranscriptCue(2, "on se retrouve au café", 5.0, 8.0),
        AudioTranscriptCue(3, "à neuf heures", 8.0, 12.0),
    )
    private val sound = CardSound("s1", "https://cdn.test/s.m4a", "Note du matin", 12.0, ImagerTranscript.of(null, cues))

    private fun input(
        style: CardSoundStyle = CardSoundStyle.WAVE, place: CardMediaPlace = CardMediaPlace.ABOVE, media: List<CardMedia> = emptyList(),
        text: String = "Écoute", clip: CardClipWindow? = null, transcript: Boolean = true, timer: Boolean = true, aspect: CardAspect = CardAspect.AUTO,
        backdrop: CardBackdrop? = null, name: CardSound = sound,
    ) = CardInput(
        quoted = null, reply = CardPart("Awa", text), template = CardTemplates.defaultId, handle = "moi", aspect = aspect, media = media, mediaPlace = place,
        sound = name, soundStyle = style, showsTranscript = transcript, showsTimer = timer, clip = clip, backdrop = backdrop,
    )

    private fun layout(input: CardInput) = CardLayoutEngine.layout(input, measure)
    private fun CardLayout.lives() = ops.filterIsInstance<CardOp.Live>()
    private fun CardLayout.said(moment: CardMoment? = null) = lives().flatMap { it.at(moment) }.filterIsInstance<CardOp.Text>().map { it.text }
    private val photo = CardMedia("p", CardMediaKind.IMAGE, "https://cdn.test/p.jpg", aspect = 1.5)

    @Test
    fun `each player is drawn inside its box, still and playing`() {
        for (style in CardSoundStyle.entries) for (moment in listOf(null, CardMoment(0.0), CardMoment(6.0), CardMoment(12.0))) {
            val player = layout(input(style)).lives().first()
            val spans = player.at(moment).mapNotNull { it.verticalSpan() }
            assertThat(player.height).isEqualTo(CardSoundPlayer.height(style, showsTimer = true))
            assertThat(spans).isNotEmpty()
            assertThat(spans.minOf { it.start }).isAtLeast(player.y - 0.001)
            assertThat(spans.maxOf { it.endInclusive }).isAtMost(player.y + player.height + 12)
        }
    }

    @Test
    fun `a still image says the length, a playing one says where it is`() {
        assertThat(layout(input(transcript = false)).said()).containsExactly("0:12")
        assertThat(layout(input(transcript = false)).said(CardMoment(4.0))).containsExactly("0:04 / 0:12")
        assertThat(layout(input(transcript = false, timer = false)).said(CardMoment(4.0))).isEmpty()
    }

    @Test
    fun `an excerpt counts its own seconds`() {
        assertThat(layout(input(transcript = false, clip = CardClipWindow(4.0, 6.0))).said(CardMoment(2.0))).containsExactly("0:02 / 0:06")
    }

    @Test
    fun `the played part of the wave takes the accent`() {
        val accent = CardTemplates.defaultId.palette.palette.accent
        val bars = layout(input(transcript = false)).lives().first().at(CardMoment(6.0)).filterIsInstance<CardOp.Bar>()

        assertThat(bars.first().color).isEqualTo(accent)
        assertThat(bars.last().color).isNotEqualTo(accent)
        assertThat(bars.count { it.color == accent }).isWithin(1).of(bars.size / 2)
    }

    @Test
    fun `the transcript shows its first lines still, then follows the phrase being said`() {
        val long = layout(input(name = sound.copy(transcript = ImagerTranscript.of(null, cues + (4..9).map { AudioTranscriptCue(it, "phrase numéro $it", 8.0 + it, 9.0 + it) }))))
        val still = long.lives().last().at(null).filterIsInstance<CardOp.Text>()
        assertThat(still).hasSize(3)
        assertThat(still.last().text).endsWith("…")

        val playing = long.lives().last().at(CardMoment(6.0))
        val lit = playing.filterIsInstance<CardOp.Panel>()
        assertThat(lit).hasSize(1)
        assertThat(playing.filterIsInstance<CardOp.Text>().joinToString(" ") { it.text }).contains("on se retrouve au café")
    }

    @Test
    fun `the transcript takes the same place whatever the instant`() {
        val block = layout(input()).lives().last()
        for (second in 0..12) {
            val spans = block.at(CardMoment(second.toDouble())).filterIsInstance<CardOp.Text>().map { it.y }
            assertThat(spans.min()).isAtLeast(block.y)
            assertThat(spans.max()).isAtMost(block.y + block.height)
        }
    }

    @Test
    fun `above, below or beside, a lone sound stays with the text`() {
        fun order(place: CardMediaPlace): List<CardPartId> = layout(input(place = place)).regions.sortedBy { it.y }.map { it.part }.filter { it == CardPartId.MEDIA || it == CardPartId.REPLY }
        assertThat(order(CardMediaPlace.BELOW)).containsExactly(CardPartId.REPLY, CardPartId.MEDIA).inOrder()
        listOf(CardMediaPlace.ABOVE, CardMediaPlace.LEFT, CardMediaPlace.RIGHT).forEach {
            assertThat(order(it)).containsExactly(CardPartId.MEDIA, CardPartId.REPLY).inOrder()
        }
    }

    @Test
    fun `behind the text the player covers the card, unless a visual does`() {
        val covering = layout(input(place = CardMediaPlace.BACKDROP))
        val behind = covering.backdrop.first() as CardOp.Live
        assertThat(behind.width to behind.height).isEqualTo(covering.width to covering.height)
        assertThat(covering.regions.map { it.part }).contains(CardPartId.TRANSCRIPT)

        val shared = layout(input(place = CardMediaPlace.BACKDROP, media = listOf(photo)))
        assertThat(shared.backdrop.first()).isInstanceOf(CardOp.Picture::class.java)
        assertThat(shared.lives()).hasSize(2)

        val chosen = layout(input(place = CardMediaPlace.BACKDROP, backdrop = CardBackdrop(photo)))
        assertThat(chosen.backdrop.first()).isInstanceOf(CardOp.Picture::class.java)
        assertThat(chosen.lives()).hasSize(2)
    }

    @Test
    fun `behind the text each player keeps the marks of the contract`() {
        fun ops(style: CardSoundStyle) = (layout(input(style, CardMediaPlace.BACKDROP)).backdrop.first() as CardOp.Live).let { it.at(null) to it }
        val (wave, box) = ops(CardSoundStyle.WAVE)
        val bars = wave.filterIsInstance<CardOp.Bar>()
        assertThat(bars.maxOf { it.height }).isAtMost(box.height * 0.5 + 0.001)
        bars.forEach { assertThat(it.y + it.height / 2).isWithin(0.001).of(box.height / 2) }
        ops(CardSoundStyle.SPECTRUM).first.filterIsInstance<CardOp.Bar>().forEach { assertThat(it.y + it.height).isWithin(0.001).of(box.height) }
        assertThat(ops(CardSoundStyle.PILL).first.filterIsInstance<CardOp.Dot>().single().radius).isWithin(0.001).of(0.34 * 1080)
        assertThat(ops(CardSoundStyle.TICKET).first.filterIsInstance<CardOp.Text>().first().font.size).isEqualTo(130.0)
        assertThat(wave.filterIsInstance<CardOp.Text>().single().y).isEqualTo(box.height - 60)
    }

    @Test
    fun `on a fixed card the transcript yields before a visual, and nothing overflows`() {
        for (style in CardSoundStyle.entries) for (aspect in CardAspect.entries) for (text in listOf("", "Écoute", "Une phrase assez longue. ".repeat(30))) {
            val card = layout(input(style, media = listOf(photo), aspect = aspect, text = text))
            assertThat(card.lives().maxOf { it.y + it.height }).isAtMost(card.height)
            assertThat(card.regions.maxOf { it.y + it.height }).isAtMost(card.height)
        }
    }

    @Test
    fun `the equalizer stays bounded and leans toward the low notes`() {
        val samples = List(200) { 0.6 }
        val levels = (0 until CardSpectrum.BANDS).map { CardSpectrum.level(it, 100.0, samples) }
        levels.forEach { assertThat(it).isIn(com.google.common.collect.Range.closed(0.06, 1.0)) }
        assertThat(levels.take(8).average()).isGreaterThan(levels.takeLast(8).average())
    }
}
