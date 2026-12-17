package me.meeshy.sdk.model.sticker.ref

import kotlin.math.floor
import kotlin.math.min

/**
 * La pose d'un texte à toutes les tailles d'une zone, en deux tours : les mots entiers d'abord, puis les mots coupés
 * entre leurs grappes. Chaque mot est mesuré une fois ; une ligne rallongée n'additionne que les chasses du mot
 * ajouté, dans l'ordre même d'une largeur (somme de gauche à droite, puis taille, puis poids), en double précision.
 */
internal class StickerTextPlacement(private val zone: StickerTextFrame) {

    data class Placed(val fontSize: Int, val lines: List<String>)

    /** Des glyphes, leurs chasses et leur somme depuis zéro. */
    private class Run(val glyphs: List<Int>, val advances: List<Double>) {
        val sum: Double = advances.fold(0.0) { total, advance -> total + advance }

        fun slice(start: Int, end: Int) = Run(glyphs.subList(start, end), advances.subList(start, end))
    }

    /** Un mot, et où commencent ses unités : ses segments au tour des mots entiers, ses grappes à celui des mots coupés. */
    private class Word(glyphs: List<Int>, font: String?) {
        val run = Run(glyphs, glyphs.map { StickerTextMetrics.advance(it, font) })
        val clusters = StickerTextMetrics.clusterStarts(glyphs)
        val segments = StickerTextMetrics.segmentStarts(glyphs, clusters)
    }

    private data class Line(val glyphs: List<Int>, val sum: Double)

    /** Une taille essayée : les lignes qu'elle offre, et ce qui tient sur une ligne. */
    private class Size(val fontSize: Int, val room: Double, val factor: Double, val width: Double) {
        fun fits(sum: Double): Boolean = sum * fontSize.toDouble() * factor <= width
    }

    fun place(text: List<Int>): Placed? {
        val words = split(trimmed(text)).map { Word(it, zone.font) }
        val sizes = candidateSizes(words)
        val unitRounds: List<(Word) -> List<Int>> =
            if (words.all { it.segments.size == it.clusters.size }) listOf({ it.segments }) else listOf({ it.segments }, { it.clusters })
        for (units in unitRounds) {
            for (size in sizes) {
                wrap(words, units, size)?.let { return Placed(size.fontSize, it) }
            }
        }
        return null
    }

    /** Les tailles, de la plus grande à la plus petite, moins celles où le texte ne peut pas tenir. */
    private fun candidateSizes(words: List<Word>): List<Size> {
        if (zone.maxFontSize < zone.minFontSize) return emptyList()
        val widest = words.fold(0.0) { widest, word -> word.run.advances.fold(widest) { a, b -> maxOf(a, b) } }
        val total = words.fold(0.0) { sum, word -> sum + word.run.sum }
        val width = zone.box.width.toDouble()
        val factor = StickerTextMetrics.widthFactor(zone.weight, zone.font)
        return (zone.maxFontSize downTo zone.minFontSize).mapNotNull { fontSize ->
            val size = Size(fontSize, room(fontSize), factor, width)
            val tooLong = total * fontSize.toDouble() * factor > size.room * width * ROUNDING_SLACK
            val hopeless = size.room < 1 || (words.isNotEmpty() && fontSize >= 0 && (!size.fits(widest) || tooLong))
            if (hopeless) null else size
        }
    }

    /** `min(maxLines, floor(hauteur / (taille × 1,2)))`, en double et dans cet ordre ; `NaN` comme en JavaScript. */
    private fun room(fontSize: Int): Double {
        val lines = floor(zone.box.height.toDouble() / (fontSize.toDouble() * StickerTextMetrics.LINE_HEIGHT))
        val allowed = zone.maxLines.toDouble()
        if (lines.isNaN() || allowed.isNaN()) return Double.NaN
        return min(allowed, lines)
    }

    /** Les lignes d'un texte à une taille ; `null` s'il faut plus de lignes que la taille n'en offre ou qu'une ligne déborde. */
    private fun wrap(words: List<Word>, units: (Word) -> List<Int>, size: Size): List<String>? {
        val lines = mutableListOf<Line>()
        val space = StickerTextMetrics.advance(0x20, zone.font)
        for (word in words) {
            val pieces = if (size.fits(word.run.sum)) listOf(word.run) else split(word.run, units(word), size)
            for (piece in pieces) {
                val last = lines.lastOrNull()
                val sum = last?.let { piece.advances.fold(it.sum + space) { a, b -> a + b } }
                if (last != null && sum != null && size.fits(sum)) {
                    lines[lines.size - 1] = Line(last.glyphs + 0x20 + piece.glyphs, sum)
                } else {
                    lines.add(Line(piece.glyphs, piece.sum))
                }
                if (lines.size.toDouble() > size.room) return null
            }
        }
        if (!(lines.size.toDouble() <= size.room) || !lines.all { size.fits(it.sum) }) return null
        return lines.map { StickerTextMetrics.text(it.glyphs) }
    }

    /** Coupe un mot trop long pour la ligne entre deux de ses unités : chaque morceau est la plus longue suite d'unités qui tienne seule. */
    private fun split(word: Run, units: List<Int>, size: Size): List<Run> {
        val starts = mutableListOf<Int>()
        var sum = 0.0
        units.forEachIndexed { index, start ->
            val end = if (index + 1 < units.size) units[index + 1] else word.advances.size
            val advances = word.advances.subList(start, end)
            val longer = advances.fold(sum) { a, b -> a + b }
            if (starts.isNotEmpty() && size.fits(longer)) {
                sum = longer
            } else {
                starts.add(start)
                sum = advances.fold(0.0) { a, b -> a + b }
            }
        }
        return starts.indices.map { index -> word.slice(starts[index], if (index + 1 < starts.size) starts[index + 1] else word.glyphs.size) }
    }

    /** Les mots d'un texte rogné, séparés par les espaces de JavaScript, sans mot vide. */
    private fun split(glyphs: List<Int>): List<List<Int>> {
        val words = mutableListOf<List<Int>>()
        var current = mutableListOf<Int>()
        for (glyph in glyphs) {
            if (StickerTextMetrics.isSpace(glyph)) {
                if (current.isNotEmpty()) words.add(current)
                current = mutableListOf()
            } else {
                current.add(glyph)
            }
        }
        if (current.isNotEmpty()) words.add(current)
        return words
    }

    companion object {
        /** La marge relative d'une borne : elle couvre de très loin les arrondis d'une somme de chasses. */
        private const val ROUNDING_SLACK = 1 + 1e-6

        /** `String.prototype.trim` : les espaces de JavaScript, aux deux bords. */
        fun trimmed(glyphs: List<Int>): List<Int> {
            val first = glyphs.indexOfFirst { !StickerTextMetrics.isSpace(it) }
            if (first < 0) return emptyList()
            val last = glyphs.indexOfLast { !StickerTextMetrics.isSpace(it) }
            return glyphs.subList(first, last + 1)
        }

        /** `String.prototype.trimEnd`. */
        fun trimmedEnd(glyphs: List<Int>): List<Int> {
            val last = glyphs.indexOfLast { !StickerTextMetrics.isSpace(it) }
            return if (last < 0) emptyList() else glyphs.subList(0, last + 1)
        }
    }
}
