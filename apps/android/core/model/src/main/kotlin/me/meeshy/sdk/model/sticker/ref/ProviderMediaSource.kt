package me.meeshy.sdk.model.sticker.ref

import kotlin.math.max
import kotlin.math.roundToLong

/**
 * Ce que sert un fournisseur d'un média : son adresse chez lui, son titre (absent ⇒ vide) et ses dimensions. Le
 * fournisseur et le média restent ceux qu'il écrit : la référence dit s'ils voyagent.
 */
data class ProviderMediaSource(
    val provider: String,
    val media: String,
    val slug: String,
    val title: String?,
    val width: Int,
    val height: Int,
)

/**
 * Les dimensions d'un média ramenées à `MAX_PROVIDER_EDGE` sur leur grand côté, proportions gardées : chaque côté
 * devient max(1, arrondi(côté × borne ÷ grand côté)), calculé en double dans cet ordre, la moitié vers le haut.
 */
internal data class ProviderMediaEdges(val width: Int, val height: Int) {
    companion object {
        fun of(width: Int, height: Int): ProviderMediaEdges? {
            val source = 1..StickerRefLimits.MAX_PROVIDER_SOURCE_EDGE
            if (width !in source || height !in source) return null
            val longest = max(width, height)
            if (longest <= StickerRefLimits.MAX_PROVIDER_EDGE) return ProviderMediaEdges(width, height)
            val scaled = { edge: Int ->
                val exact = edge.toDouble() * StickerRefLimits.MAX_PROVIDER_EDGE.toDouble() / longest.toDouble()
                max(1, roundHalfAwayFromZero(exact).toInt())
            }
            return ProviderMediaEdges(scaled(width), scaled(height))
        }

        private fun roundHalfAwayFromZero(value: Double): Long =
            if (value >= 0) (value + 0.5).let { kotlin.math.floor(it) }.toLong() else -((-value).roundToLong())
    }
}

/**
 * **Le titre d'un média de fournisseur tel qu'il part** : (1) un séparateur devient une espace, tout autre caractère
 * interdit s'efface ; (2) une balise hors d'un drapeau dessiné efface toutes les balises ; (3) les espaces U+0020 se
 * resserrent et quittent les bords ; (4) au-delà de la borne, le plus long début de points de code entiers qui tienne
 * en une unité de moins, rejoué par (2) et (3), suivi de « … ».
 */
internal object ProviderMediaTitle {

    /** La part des caractères interdits qui SÉPARE des mots : contrôles C0 et C1, séparateurs de ligne et de paragraphe. */
    val SEPARATORS: List<IntRange> = listOf(0x0000..0x001F, 0x007F..0x009F, 0x2028..0x2029)

    private const val SPACE = 0x20
    private const val ELLIPSIS = "…"

    fun normalized(title: String?): String {
        val clean = cleaned(withoutForbidden((title ?: "").codePoints().toArray().toList()))
        val limit = StickerRefLimits.MAX_PROVIDER_TITLE_LENGTH
        if (units(clean) <= limit) return text(clean)
        return text(cleaned(head(clean, limit - 1))) + ELLIPSIS
    }

    private fun withoutForbidden(points: List<Int>): List<Int> = points.mapNotNull { point ->
        when {
            StickerTextLaw.contains(SEPARATORS, point) -> SPACE
            StickerTextLaw.contains(StickerTextLaw.FORBIDDEN, point) -> null
            else -> point
        }
    }

    private fun cleaned(points: List<Int>): List<Int> = tight(withoutStrayTags(points))

    private fun withoutStrayTags(points: List<Int>): List<Int> =
        if (StickerTextLaw.tagsOnlyInFlags(points.toIntArray())) points else points.filterNot(StickerTextLaw::isTag)

    private fun tight(points: List<Int>): List<Int> {
        val tight = points.filterIndexed { index, point -> !(point == SPACE && index > 0 && points[index - 1] == SPACE) }
        val start = if (tight.firstOrNull() == SPACE) 1 else 0
        val end = if (tight.size > start && tight.last() == SPACE) tight.size - 1 else tight.size
        return tight.subList(start, end)
    }

    /** Le plus long début de points de code ENTIERS qui tienne en `limit` unités UTF-16. */
    private fun head(points: List<Int>, limit: Int): List<Int> {
        var used = 0
        var count = 0
        for (point in points.take(limit)) {
            val width = Character.charCount(point)
            if (used + width > limit) break
            used += width
            count += 1
        }
        return points.take(count)
    }

    private fun units(points: List<Int>): Int = points.sumOf(Character::charCount)

    private fun text(points: List<Int>): String = buildString { points.forEach(::appendCodePoint) }
}
