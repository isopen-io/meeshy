package me.meeshy.app.chat.export

import me.meeshy.sdk.model.AudioTranscriptCue

/**
 * **LA TRANSCRIPTION SOUS UN SON** (miroir de `MessageCardTranscriptBlock`) : les phrases de l'extrait, coupées à la largeur de
 * leur colonne. Sa hauteur ne dépend pas de l'instant. Fixe, elle montre ses premières lignes ; animée, la phrase en cours est
 * surlignée et les lignes défilent pour la garder en vue.
 */
internal class CardTranscriptBlock private constructor(
    private val cues: List<AudioTranscriptCue>,
    private val lines: List<Line>,
    private val font: CardFont,
    private val visible: Int,
    private val from: Double,
    private val palette: CardPalette,
    private val measure: CardMeasure,
) {
    /** Une ligne et la phrase dont elle est tirée. */
    private class Line(val text: String, val cue: Int)

    private val lineHeight = cardRound(font.size * LEADING)
    val height: Double get() = visible * lineHeight

    fun ops(x: Double, y: Double, width: Double, moment: CardMoment?): List<CardOp> {
        val now = moment?.let { from + it.elapsed }
        val active = now?.let { AudioTranscriptCue.activeIndex(cues, it) }
        val shown = if (moment == null) opening(width) else window(active ?: cues.indexOfLast { (it.start ?: Double.POSITIVE_INFINITY) <= (now ?: 0.0) })
        return shown.flatMapIndexed { row, line ->
            val direction = CardText.direction(cues[line.cue].text)
            val rtl = direction == CardTextDirection.RTL
            val baseline = y + row * lineHeight + cardRound(font.size)
            val start = if (rtl) x + width else x
            val lit = line.cue == active
            listOfNotNull(
                if (lit) highlight(line.text, start, baseline, width, rtl) else null,
                CardOp.Text(
                    line.text, start, baseline, font, if (lit) palette.replyInk else palette.quoteInk,
                    if (rtl) CardAlignment.RIGHT else CardAlignment.LEFT, direction, pinned = true,
                ),
            )
        }
    }

    private fun highlight(text: String, start: Double, baseline: Double, width: Double, rtl: Boolean): CardOp {
        val pad = font.size * 0.3
        val length = minOf(width, measure(text, font))
        return CardOp.Panel(
            (if (rtl) start - length else start) - pad, baseline - font.size * 0.98, length + 2 * pad, font.size * 1.32, font.size * 0.3, palette.accent.withAlpha(0.26),
        )
    }

    private fun opening(width: Double): List<Line> {
        val cut = CardText.truncate(lines.map { it.text }, visible, width, font, measure)
        return lines.take(visible).mapIndexed { index, line -> Line(cut[index].let { if (it.endsWith(".…")) it.dropLast(2) + "…" else it }, line.cue) }
    }

    /** Les lignes autour de la phrase [current] : une ligne de ce qui vient d'être dit, quand la phrase tient dans le reste. */
    private fun window(current: Int): List<Line> {
        val anchor = lines.indexOfFirst { it.cue == current }.coerceAtLeast(0)
        val spoken = lines.count { it.cue == current }
        val context = if (anchor > 0 && spoken < visible) 1 else 0
        val first = (anchor - context).coerceIn(0, lines.size - visible)
        return lines.subList(first, first + visible)
    }

    companion object {
        const val MAX_LINES = 3
        const val GAP = 26.0
        private const val SIZE = 36.0
        private const val LEADING = 1.34

        /** `null` : masquée, absente, ou muette sur l'extrait. */
        fun of(input: CardInput, width: Double, palette: CardPalette, measure: CardMeasure, visible: Int): CardTranscriptBlock? {
            val sound = input.sound ?: return null
            val transcript = sound.transcript?.takeIf { input.showsTranscript && visible > 0 } ?: return null
            val cues = transcript.within(input.clip, sound.durationSeconds)
            val typeface = (input.transcriptTypeface ?: input.template.typeface).typeface
            val font = CardFont(typeface.replyFace, cardRound(SIZE * typeface.replyScale))
            val lines = cues.flatMapIndexed { index, cue -> CardText.wrap(cue.text, width, font, measure).filter { it.isNotEmpty() }.map { Line(it, index) } }
            if (lines.isEmpty()) return null
            return CardTranscriptBlock(cues, lines, font, minOf(visible, lines.size), input.clip?.start ?: 0.0, palette, measure)
        }
    }
}
