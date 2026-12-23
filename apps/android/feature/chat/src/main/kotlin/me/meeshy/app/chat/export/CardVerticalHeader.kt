package me.meeshy.app.chat.export

import java.text.BreakIterator

/** L'en-tête DEBOUT dans sa colonne (miroir de `verticalHeaderOps`, iOS) : lettre à lettre, ou couché, lu en montant ou en descendant. */
internal class CardVerticalHeader(
    private val title: String?,
    private val date: String?,
    private val canvas: CardCanvas,
    private val palette: CardPalette,
    private val measure: CardMeasure,
) {
    private class Letter(val text: String, val font: CardFont, val color: CardColor) {
        val step: Double get() = font.size * 1.22
    }

    private val x = canvas.padX + CardMetrics.GUTTER / 2

    fun ops(orientation: CardHeaderOrientation, height: Double): List<CardOp> {
        val room = height - 2 * canvas.padY
        return when (orientation) {
            CardHeaderOrientation.HORIZONTAL -> emptyList()
            CardHeaderOrientation.STACKED -> stacked(room)
            CardHeaderOrientation.ROTATED_UP -> rotated(room, up = true)
            CardHeaderOrientation.ROTATED_DOWN -> rotated(room, up = false)
        }
    }

    private fun stacked(room: Double): List<CardOp> {
        val dateFont = CardFont(CardFace.system(500), 24.0)
        val name = title?.let { signs(it, CardFont(CardFace.system(800), 30.0), palette.replyInk) }.orEmpty()
        val day = date?.let { signs(it, dateFont, palette.quoteInk) }.orEmpty()
        val spacer = if (name.isEmpty() || day.isEmpty()) emptyList() else listOf(Letter(" ", dateFont, palette.quoteInk))
        val letters = kept(name + spacer + day, room)
        val top = canvas.padY + maxOf(0.0, (room - letters.sumOf { it.step }) / 2)
        val tops = letters.runningFold(top) { cursor, letter -> cursor + letter.step }
        return letters.mapIndexedNotNull { index, letter ->
            if (letter.text.isBlank()) return@mapIndexedNotNull null
            CardOp.Text(
                letter.text, x, tops[index] + letter.font.size * 0.9, letter.font, letter.color, CardAlignment.CENTER, CardText.direction(letter.text), pinned = true,
            )
        }
    }

    /** Ce qui tient dans la colonne ; la dernière lettre cède sa place à « … » quand la suite n'y tient pas. */
    private fun kept(letters: List<Letter>, room: Double): List<Letter> {
        val bottoms = letters.runningFold(0.0) { used, letter -> used + letter.step }.drop(1)
        val fitting = bottoms.count { it <= room }
        if (fitting == letters.size || fitting == 0) return letters.take(fitting)
        val last = letters[fitting - 1]
        return letters.take(fitting - 1) + Letter("…", last.font, last.color)
    }

    private fun rotated(room: Double, up: Boolean): List<CardOp> {
        val font = CardFont(CardFace.system(700), 32.0)
        val whole = listOfNotNull(title, date).joinToString(" · ")
        val line = CardText.truncate(CardText.wrap(whole, room, font, measure), 1, room, font, measure).firstOrNull() ?: whole
        val length = minOf(room, measure(line, font))
        val y = canvas.padY + if (up) (room + length) / 2 else (room - length) / 2
        val text = CardOp.Text(line, x, y, font, palette.replyInk, CardAlignment.LEFT, CardText.direction(line), pinned = true)
        return listOf(CardOp.Group(if (up) -Math.PI / 2 else Math.PI / 2, x, y, listOf(text)))
    }

    /** Un signe lu, pas une unité de code : un emoji ou une lettre accentuée ne se coupe pas. */
    private fun signs(text: String, font: CardFont, color: CardColor): List<Letter> {
        val cuts = BreakIterator.getCharacterInstance().apply { setText(text) }
        return generateSequence(cuts.first()) { cuts.next().takeIf { it != BreakIterator.DONE } }.toList()
            .zipWithNext { from, to -> Letter(text.substring(from, to), font, color) }
    }
}
