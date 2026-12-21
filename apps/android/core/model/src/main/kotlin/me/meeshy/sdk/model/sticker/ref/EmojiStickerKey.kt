package me.meeshy.sdk.model.sticker.ref

/**
 * **La clé d'un emoji (#23141, #23225)** — `emojiStickerKey` et `emojiGlyphFromStickerKey` de
 * `packages/shared/types/sticker-ref.ts` : ses points de code en hexadécimal minuscule, sans zéro de tête, joints
 * par « - ». Au plus seize points ; un chiffre, « # » ou « * » n'y entre que fermé par la touche U+20E3 ; un liant,
 * une touche ou un sélecteur de présentation ne l'ouvre jamais.
 */
object EmojiStickerKey {

    /** Ce qui peut ouvrir ou composer une clé d'emoji. */
    val SCALARS: List<IntRange> = listOf(
        0x00A9..0x00A9, 0x00AE..0x00AE, 0x203C..0x203C, 0x2049..0x2049, 0x2122..0x2122,
        0x2139..0x2139, 0x2194..0x2199, 0x21A9..0x21AA, 0x231A..0x231B, 0x2328..0x2328,
        0x23CF..0x23CF, 0x23E9..0x23F3, 0x23F8..0x23FA, 0x24C2..0x24C2, 0x25AA..0x25AB,
        0x25B6..0x25B6, 0x25C0..0x25C0, 0x25FB..0x25FE, 0x2600..0x27BF, 0x2934..0x2935,
        0x2B05..0x2B07, 0x2B1B..0x2B1C, 0x2B50..0x2B50, 0x2B55..0x2B55, 0x3030..0x3030,
        0x303D..0x303D, 0x3297..0x3297, 0x3299..0x3299, 0x1F000..0x1FFFD,
    )

    /** Ce qui compose une clé sans l'ouvrir : liant (ZWJ), touche, sélecteurs de présentation. */
    val COMPONENTS: List<IntRange> = listOf(0x200D..0x200D, 0x20E3..0x20E3, 0xFE0E..0xFE0F)

    /** Ce que l'identité d'un emoji ignore : avec ou sans sélecteur, c'est le même emoji. */
    val PRESENTATION_SELECTORS: List<IntRange> = listOf(0xFE0E..0xFE0F)

    /** Un chiffre, « # » ou « * » : ils n'entrent dans une clé que fermés par la touche. */
    val KEYCAP_BASES: List<IntRange> = listOf(0x0023..0x0023, 0x002A..0x002A, 0x0030..0x0039)

    private const val ZERO_WIDTH_JOINER = 0x200D
    private const val EMOJI_PRESENTATION = 0xFE0F
    private const val COMBINING_KEYCAP = 0x20E3

    /** La clé d'un emoji, ou `null` si le texte n'en est pas un. */
    fun keyForGlyph(glyph: String): String? {
        if (glyph.length > StickerRefLimits.MAX_EMOJI_CODE_POINTS * 2) return null
        val points = glyph.codePoints().toArray()
        if (!isEmojiSequence(points)) return null
        return points.joinToString("-") { it.toString(16) }
    }

    /** Le glyphe d'une clé d'emoji, ou `null` si la clé n'en désigne aucun. */
    fun glyphForKey(key: String): String? {
        val hexes = key.split('-')
        if (hexes.size !in 1..StickerRefLimits.MAX_EMOJI_CODE_POINTS || !hexes.all(::isHexCodePoint)) return null
        val points = hexes.map { it.toInt(16) }.toIntArray()
        if (!isEmojiSequence(points) || points.any { !Character.isValidCodePoint(it) }) return null
        return buildString { points.forEach(::appendCodePoint) }
    }

    /** La clé sans ses sélecteurs de présentation : ce que l'identité d'un item retient. */
    internal fun identityKey(key: String): String = key.split('-')
        .filter { hex -> hex.toIntOrNull(16)?.let { !StickerTextLaw.contains(PRESENTATION_SELECTORS, it) } ?: true }
        .joinToString("-")

    /** `[1-9a-f][0-9a-f]{0,5}` : un point de code en hexadécimal minuscule, sans zéro de tête. */
    private fun isHexCodePoint(hex: String): Boolean =
        hex.length in 1..6 && hex.first() != '0' && hex.all { it in '0'..'9' || it in 'a'..'f' }

    internal fun isEmojiSequence(points: IntArray): Boolean {
        if (points.size !in 1..StickerRefLimits.MAX_EMOJI_CODE_POINTS || points.last() == ZERO_WIDTH_JOINER ||
            !StickerTextLaw.tagsOnlyInFlags(points)
        ) return false
        return points.indices.all { index ->
            val point = points[index]
            StickerTextLaw.contains(SCALARS, point) ||
                (StickerTextLaw.contains(KEYCAP_BASES, point) && closesKeycap(points, index)) ||
                (index > 0 && StickerTextLaw.contains(COMPONENTS, point)) ||
                StickerTextLaw.isTag(point)
        }
    }

    private fun closesKeycap(points: IntArray, index: Int): Boolean {
        val next = points.getOrNull(index + 1)
        val after = points.getOrNull(index + 2)
        return next == COMBINING_KEYCAP || (next == EMOJI_PRESENTATION && after == COMBINING_KEYCAP)
    }
}
