package me.meeshy.sdk.model.sticker.ref

/**
 * **Les mesures de la loi** : un glyphe est un POINT DE CODE, une grappe se lit dans la catégorie M et des tables
 * fixes (jamais dans la segmentation de la plateforme), les espaces sont le `\s` de JavaScript, et le sens se lit
 * dans la catégorie générale L, jamais dans la classe bidi.
 */
object StickerTextMetrics {

    /** Interligne, en multiple de la taille de police. */
    const val LINE_HEIGHT = 1.2
    const val ELLIPSIS = "…"

    const val FULL_WIDTH_FROM = 0x2E80
    val NARROW: Set<Int> = "il.,:;|!'’ı".codePoints().toArray().toSet()
    val WIDE: Set<Int> = "MWmw@%&".codePoints().toArray().toSet()
    private const val SPACE_ADVANCE = 0.34

    /** Les espaces et fins de ligne d'ECMAScript (`\s`, `String.prototype.trim`). */
    val SPACES: Set<Int> = setOf(
        0x0009, 0x000A, 0x000B, 0x000C, 0x000D, 0x0020, 0x00A0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003,
        0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF,
    )

    /** Ce qui prolonge la grappe en cours sans être de catégorie M. */
    val CLUSTER_EXTENDERS: List<IntRange> = listOf(
        0x0E33..0x0E33, 0x0EB3..0x0EB3, 0x1160..0x11FF, 0x200C..0x200D, 0xD7B0..0xD7FF,
        0xFF9E..0xFF9F, 0x1F3FB..0x1F3FF, 0xE0020..0xE007F,
    )

    /** Ce qui lie à sa grappe le glyphe qui le suit. */
    val CLUSTER_JOINERS: List<IntRange> = listOf(
        0x0600..0x0605, 0x06DD..0x06DD, 0x070F..0x070F, 0x0890..0x0891, 0x08E2..0x08E2,
        0x094D..0x094D, 0x09CD..0x09CD, 0x0ACD..0x0ACD, 0x0B4D..0x0B4D, 0x0C4D..0x0C4D,
        0x0D4D..0x0D4E, 0x1100..0x115F, 0x200D..0x200D, 0xA960..0xA97F, 0x110BD..0x110BD,
        0x110CD..0x110CD, 0x111C2..0x111C3, 0x113D1..0x113D1, 0x1193F..0x1193F, 0x11941..0x11941,
        0x11A3A..0x11A3A, 0x11A84..0x11A89, 0x11D46..0x11D46, 0x11F02..0x11F02,
    )

    /** Les écritures qui ne séparent pas leurs mots par des espaces. */
    val IDEOGRAPHIC: List<IntRange> = listOf(
        0x2E80..0x2FDF, 0x3040..0x30FF, 0x3400..0x4DBF, 0x4E00..0x9FFF, 0xF900..0xFAFF,
        0xFF66..0xFF9F, 0x1F1E6..0x1FAFF, 0x20000..0x3FFFF,
    )

    /** Les écritures de droite à gauche : une LETTRE qui y tombe va de droite à gauche. */
    val RTL_RANGES: List<IntRange> = listOf(
        0x0590..0x08FF, 0xFB1D..0xFDFF, 0xFE70..0xFEFF, 0x10800..0x10FFF, 0x1E800..0x1EFFF,
    )

    val LTR_MARKS: Set<Int> = setOf(0x200E)
    val RTL_MARKS: Set<Int> = setOf(0x061C, 0x200F)
    val ISOLATE_OPENERS: Set<Int> = setOf(0x2066, 0x2067, 0x2068)
    const val ISOLATE_CLOSER = 0x2069

    private val REGIONAL_INDICATORS = 0x1F1E6..0x1F1FF

    private val ZONE_FONT_WIDE: Set<Int> = WIDE + setOf(0xC6, 0xE6, 0xDF)
    private val ZONE_FONT_CAPITALS: List<IntRange> = listOf(0x41..0x5A, 0xC0..0xD6, 0xD8..0xDE)
    private val ZONE_FONT_SMALLS: List<IntRange> = listOf(0x30..0x39, 0x61..0x7A, 0xDF..0xF6, 0xF8..0xFF)
    private val ZONE_FONT_SYMBOLS: List<IntRange> = listOf(0x21..0x2F, 0x3A..0x40, 0x5B..0x60, 0x7B..0x7E)

    /** La classe d'un glyphe dans une police de zone, dans cet ordre ; `null` : la police ne le mesure pas. */
    fun zoneGlyphClass(code: Int): StickerZoneGlyphClass? = when {
        code == 0x20 -> StickerZoneGlyphClass.SPACE
        code in NARROW -> StickerZoneGlyphClass.NARROW
        code in ZONE_FONT_WIDE -> StickerZoneGlyphClass.WIDE
        ZONE_FONT_CAPITALS.any { code in it } -> StickerZoneGlyphClass.CAPITAL
        ZONE_FONT_SMALLS.any { code in it } -> StickerZoneGlyphClass.SMALL
        ZONE_FONT_SYMBOLS.any { code in it } -> StickerZoneGlyphClass.SYMBOL
        else -> null
    }

    /** La police d'une zone, si le lecteur la connaît. */
    fun zoneFont(font: String?): StickerZoneFont? = font?.let(StickerZoneFonts.TABLE::get)

    /** La chasse d'un glyphe dans la police d'une zone : celle de sa classe, ou celle de la loi. */
    fun advance(code: Int, font: String?): Double {
        val known = zoneFont(font) ?: return advance(code)
        val glyphClass = zoneGlyphClass(code) ?: return advance(code)
        return known.advances.advance(glyphClass)
    }

    /** Le facteur du poids : 1 dans une police connue, dont les chasses sont mesurées à sa graisse. */
    internal fun widthFactor(weight: StickerTextWeight, font: String?): Double =
        if (zoneFont(font) == null) weight.factor else 1.0

    /** La chasse COMPTÉE d'un glyphe, en fraction de la taille de police. Les règles se lisent dans cet ordre. */
    fun advance(code: Int): Double = when {
        code == 0x20 -> SPACE_ADVANCE
        code in NARROW -> 0.36
        code in WIDE -> 0.98
        code >= FULL_WIDTH_FROM -> 1.12
        code in 0x41..0x5A -> 0.78
        else -> 0.64
    }

    /** Les grappes d'un texte, dans l'ordre : la mise en page ne coupe jamais dans une grappe. */
    fun clusters(text: String): List<String> {
        val glyphs = text.codePoints().toArray().toList()
        return pieces(glyphs, clusterStarts(glyphs))
    }

    /** Le sens d'un texte : le premier caractère qui DÉCIDE, hors d'un isolat, le donne ; rien ne décide : de gauche à droite. */
    fun direction(text: String): StickerTextDirection {
        var isolates = 0
        for (code in text.codePoints().toArray()) {
            when {
                code in ISOLATE_OPENERS -> isolates += 1
                code == ISOLATE_CLOSER -> isolates = maxOf(0, isolates - 1)
                isolates > 0 -> Unit
                code in LTR_MARKS -> return StickerTextDirection.LTR
                code in RTL_MARKS -> return StickerTextDirection.RTL
                isLetter(code) -> return if (StickerTextLaw.contains(RTL_RANGES, code)) StickerTextDirection.RTL else StickerTextDirection.LTR
            }
        }
        return StickerTextDirection.LTR
    }

    /**
     * Où commence chaque grappe : le premier glyphe en commence une, et chaque suivant prolonge la grappe en cours s'il
     * est de catégorie M, s'il est un prolongateur, si celui qui le précède est un liant, ou s'il complète la paire
     * d'indicateurs régionaux d'un drapeau.
     */
    internal fun clusterStarts(glyphs: List<Int>): List<Int> {
        val starts = mutableListOf<Int>()
        var regional = 0
        glyphs.forEachIndexed { index, code ->
            val continues = index > 0 && (
                isMark(code) || StickerTextLaw.contains(CLUSTER_EXTENDERS, code) ||
                    StickerTextLaw.contains(CLUSTER_JOINERS, glyphs[index - 1]) ||
                    (code in REGIONAL_INDICATORS && regional % 2 == 1)
                )
            if (!continues) starts.add(index)
            regional = if (code in REGIONAL_INDICATORS) regional + 1 else 0
        }
        return starts
    }

    /** Parmi les débuts de grappes d'un mot, ceux où il se coupe au tour des mots entiers. */
    internal fun segmentStarts(glyphs: List<Int>, clusters: List<Int>): List<Int> {
        val ideographic = clusters.map { StickerTextLaw.contains(IDEOGRAPHIC, glyphs[it]) }
        return clusters.indices.filter { it == 0 || (ideographic[it - 1] && ideographic[it]) }.map { clusters[it] }
    }

    internal fun pieces(glyphs: List<Int>, starts: List<Int>): List<String> = starts.indices.map { index ->
        val end = if (index + 1 < starts.size) starts[index + 1] else glyphs.size
        text(glyphs.subList(starts[index], end))
    }

    internal fun text(glyphs: List<Int>): String = buildString { glyphs.forEach(::appendCodePoint) }

    internal fun isSpace(code: Int): Boolean = code in SPACES

    private fun isMark(code: Int): Boolean = when (Character.getType(code).toByte()) {
        Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK -> true
        else -> false
    }

    private fun isLetter(code: Int): Boolean = when (Character.getType(code).toByte()) {
        Character.UPPERCASE_LETTER, Character.LOWERCASE_LETTER, Character.TITLECASE_LETTER,
        Character.MODIFIER_LETTER, Character.OTHER_LETTER -> true
        else -> false
    }
}

/** Les classes de glyphe qu'une police de zone mesure (#23530). */
enum class StickerZoneGlyphClass { SPACE, NARROW, WIDE, CAPITAL, SMALL, SYMBOL }
