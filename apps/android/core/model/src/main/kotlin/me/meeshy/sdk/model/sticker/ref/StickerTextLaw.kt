package me.meeshy.sdk.model.sticker.ref

/**
 * **La loi d'un texte de sticker (#23141, #23225)** — `isStickerText` et `isFilledStickerText` de
 * `packages/shared/types/sticker-ref.ts` : le repli d'une référence, le texte d'une zone, un titre. Au plus
 * `maxLength` unités UTF-16, aucun caractère interdit, une balise seulement dans un drapeau de subdivision dessiné.
 * Une demi-paire de substitution isolée, qu'une `String` Kotlin peut porter comme une chaîne JavaScript, est interdite.
 */
object StickerTextLaw {

    /** Contrôles C0 et C1, séparateurs de ligne et de paragraphe, formatage bidirectionnel, demi-paires de substitution. */
    val FORBIDDEN: List<IntRange> = listOf(
        0x0000..0x001F, 0x007F..0x009F, 0x061C..0x061C, 0x200E..0x200F,
        0x2028..0x202E, 0x2066..0x2069, 0xD800..0xDFFF,
    )

    /** Ce qui ne montre rien : un texte fait seulement d'eux est blanc. */
    val BLANK: List<IntRange> = listOf(
        0x0020..0x0020, 0x00A0..0x00A0, 0x00AD..0x00AD, 0x034F..0x034F, 0x115F..0x1160,
        0x1680..0x1680, 0x17B4..0x17B5, 0x180B..0x180F, 0x2000..0x200D, 0x202F..0x202F,
        0x205F..0x2065, 0x206A..0x206F, 0x2800..0x2800, 0x3000..0x3000, 0x3164..0x3164,
        0xFE00..0xFE0F, 0xFEFF..0xFEFF, 0xFFA0..0xFFA0, 0xFFF0..0xFFF8, 0x1BCA0..0x1BCA3,
        0x1D173..0x1D17A, 0xE0000..0xE0FFF,
    )

    const val FLAG_BASE = 0x1F3F4
    val FLAG_TAGS: IntRange = 0xE0020..0xE007E
    const val CANCEL_TAG = 0xE007F

    /** Une balise est un caractère ASCII décalé de U+E0000. */
    const val TAG_OFFSET = 0xE0000

    /** Les drapeaux de subdivision que les plateformes dessinent, par la suite ASCII de leurs balises. */
    val SUBDIVISION_FLAGS: List<String> = listOf("gbeng", "gbsct", "gbwls")

    fun isStickerText(text: String, maxLength: Int): Boolean {
        if (text.length > maxLength) return false
        val points = text.codePoints().toArray()
        return points.none { contains(FORBIDDEN, it) } && tagsOnlyInFlags(points)
    }

    /** La même loi, pour un texte qui doit montrer quelque chose : un repli, un texte de zone. */
    fun isFilledStickerText(text: String, maxLength: Int): Boolean = isStickerText(text, maxLength) && !isBlank(text)

    /** Un texte vide est blanc. */
    fun isBlank(text: String): Boolean = text.codePoints().allMatch { contains(BLANK, it) }

    internal fun contains(ranges: List<IntRange>, point: Int): Boolean = ranges.any { point in it }

    internal fun isTag(point: Int): Boolean = point in FLAG_TAGS || point == CANCEL_TAG

    private sealed interface TagScan {
        data object Text : TagScan
        data object Flag : TagScan
        data class Tags(val spec: String) : TagScan
        data object Stray : TagScan
    }

    /** Une balise ne sert qu'à un drapeau de subdivision dessiné : U+1F3F4, les balises d'un des `SUBDIVISION_FLAGS`, puis U+E007F. */
    internal fun tagsOnlyInFlags(points: IntArray): Boolean {
        var scan: TagScan = TagScan.Text
        for (point in points) {
            scan = next(scan, point)
            if (scan == TagScan.Stray) return false
        }
        return scan == TagScan.Text || scan == TagScan.Flag
    }

    private fun next(scan: TagScan, point: Int): TagScan {
        if (point in FLAG_TAGS) {
            val ascii = (point - TAG_OFFSET).toChar()
            return when (scan) {
                TagScan.Flag -> TagScan.Tags(ascii.toString())
                is TagScan.Tags -> TagScan.Tags(scan.spec + ascii)
                else -> TagScan.Stray
            }
        }
        if (point == CANCEL_TAG) {
            return if (scan is TagScan.Tags && scan.spec in SUBDIVISION_FLAGS) TagScan.Text else TagScan.Stray
        }
        if (scan is TagScan.Tags) return TagScan.Stray
        return if (point == FLAG_BASE) TagScan.Flag else TagScan.Text
    }
}
