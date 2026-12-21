package me.meeshy.sdk.model.sticker.ref

/**
 * **Les plafonds du manifeste d'une version de pack (#23141, #23225)** — `STICKER_PACK_REVISION_LIMITS` de
 * `packages/shared/types/sticker-pack-revision.ts`, ceux qu'il emprunte compris : les vecteurs communs les portent
 * un par un. Toute longueur de texte se compte en unités UTF-16 ; chaque borne est comprise.
 */
object StickerPackRevisionLimits {
    const val MAX_REV = StickerRefLimits.MAX_REV
    const val MAX_PACK_SLUG_LENGTH = 24
    const val MAX_PUBLISHER_SLUG_LENGTH = 40
    const val MAX_PUBLISHER_NAME_LENGTH = 60
    const val MAX_NAME_LENGTH = 40
    const val MAX_DESCRIPTION_LENGTH = 280
    const val MAX_PRICE = 10_000
    const val MAX_CATEGORIES = 100
    const val MAX_CATEGORY_KEY_LENGTH = 32
    const val MAX_CATEGORY_LABEL_LENGTH = 40
    const val MIN_ITEMS = 3
    const val MAX_ITEMS = 1000
    const val MAX_KEY_LENGTH = StickerRefLimits.MAX_KEY_LENGTH
    const val MAX_TITLE_LENGTH = 80
    const val MAX_ALT_LENGTH = 32
    const val MAX_KEYWORDS = 24
    const val MAX_KEYWORD_LENGTH = 64

    /** Une variante par langue, et une pour toutes. */
    val MAX_VARIANTS: Int = StickerRefLimits.PACK_LANGUAGES.size + 1
    const val MAX_VARIANT_BYTES = 2_147_483_647
    const val MAX_ZONES = 3

    /** Le carré de référence des zones de texte, en pixels. */
    const val CANVAS = 512
    const val MIN_ZONE_EDGE = 32

    /** L'inclinaison d'une zone au plus, en degrés de part et d'autre (#23796). */
    const val MAX_ZONE_ROTATION = 45
    const val MAX_ZONE_FONT_LENGTH = 40
    const val MAX_ZONE_LABEL_LENGTH = 24
    const val MAX_SLOT_LENGTH = StickerRefLimits.MAX_SLOT_NAME_LENGTH
    const val MAX_ZONE_TEXT_LENGTH = 60
    const val MAX_ZONE_LINES = 3
    const val MIN_FONT_SIZE = 14
    const val MAX_FONT_SIZE = 96
    const val MAX_COMBINATIONS = 40
    const val MAX_COMBINATION_KEY_LENGTH = 32

    /** Les espaces et fins de ligne d'ECMAScript (ceux que retire `trim`) : aucun texte du manifeste n'en commence ni n'en finit. */
    val TEXT_WHITESPACE: List<IntRange> = listOf(
        0x0009..0x000D, 0x0020..0x0020, 0x00A0..0x00A0, 0x1680..0x1680, 0x2000..0x200A,
        0x2028..0x2029, 0x202F..0x202F, 0x205F..0x205F, 0x3000..0x3000, 0xFEFF..0xFEFF,
    )

    /**
     * Les slugs qu'aucun pack de stickers ne prend : les segments d'adresse de l'API des packs et les onglets fixes
     * des boutiques, puis les noms que prend la référence.
     */
    val RESERVED_SLUGS: List<String> =
        listOf("submissions", "pending", "installed", "mine", "favorites", "shop", "aliases") + StickerRefLimits.REFERENCE_NAMESPACES

    /** Un texte du manifeste tel quel : la loi d'un texte de référence qui montre quelque chose, sans espace à un bord. */
    internal fun isText(text: String, max: Int): Boolean =
        StickerTextLaw.isFilledStickerText(text, max) &&
            listOf(text.first(), text.last()).none { StickerTextLaw.contains(TEXT_WHITESPACE, it.code) }

    /** `PACK_SLUG_PATTERN` ou `STICKER_ITEM_KEY_PATTERN`, au plus `max`. */
    internal fun isSlug(text: String, max: Int): Boolean = text.length <= max && StickerRefPattern.isSlug(text)

    /** `^[a-z0-9]+(?:-[a-z0-9]+)*$`, au plus `MAX_ZONE_FONT_LENGTH` : l'identifiant d'une police de zone. */
    internal fun isZoneFont(text: String): Boolean =
        text.length <= MAX_ZONE_FONT_LENGTH && text.split('-').all { part -> part.isNotEmpty() && part.all { it in 'a'..'z' || it in '0'..'9' } }

    /** `^#[0-9a-fA-F]{6}$`. */
    internal fun isColor(text: String): Boolean =
        text.length == 7 && text[0] == '#' && text.drop(1).all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }
}
