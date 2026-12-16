package me.meeshy.sdk.model.sticker.ref

/**
 * **Les bornes d'une référence de sticker (#23141, #23225)** — `STICKER_REF_LIMITS` de
 * `packages/shared/types/sticker-ref.ts`, que les vecteurs communs portent un par un. Toute longueur de texte se
 * compte en unités UTF-16, comme le web la compte (et comme `String.length` la compte ici).
 */
object StickerRefLimits {
    const val MAX_REV = 2_147_483_647
    const val MAX_PACK_SLUG_LENGTH = 24
    const val MAX_KEY_LENGTH = 64
    const val MAX_ALT_LENGTH = 100
    const val MAX_SLOTS = 3
    const val MAX_SLOT_NAME_LENGTH = 32
    const val MAX_SLOT_TEXT_LENGTH = 60
    const val USER_ID_LENGTH = 32
    const val MAX_EMOJI_CODE_POINTS = 16
    const val MAX_PROVIDER_SLUG_LENGTH = 200
    const val MAX_PROVIDER_TITLE_LENGTH = 140
    const val MAX_PROVIDER_EDGE = 4096
    const val MAX_PROVIDER_SOURCE_EDGE = 2_147_483_647

    /** Les sept langues d'un pack, dans leur ordre (`PACK_LANGUAGES`). */
    val PACK_LANGUAGES: List<String> = listOf("fr", "en", "es", "pt", "de", "it", "ar")

    /** Les noms que prend la référence pour ses genres sans pack (`STICKER_REFERENCE_PACK_SLUGS`) : aucun pack ne les prend. */
    val REFERENCE_NAMESPACES: List<String> = listOf("user", "emoji", "klipy")
}

/** Les motifs ASCII des slugs et des clés, lus caractère par caractère, sans expression régulière. */
internal object StickerRefPattern {

    private fun isLower(c: Char) = c in 'a'..'z'
    private fun isUpper(c: Char) = c in 'A'..'Z'
    private fun isDigit(c: Char) = c in '0'..'9'
    private fun isAlphanumeric(c: Char) = isLower(c) || isUpper(c) || isDigit(c)

    /** `^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$`. */
    fun isSlug(text: String): Boolean =
        text.isNotEmpty() && text.first() != '-' && text.last() != '-' &&
            text.all { isLower(it) || isDigit(it) || it == '-' }

    /** `^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$`, au plus `MAX_KEY_LENGTH`, sans « .. » : jamais un chemin. */
    fun isItemKey(text: String): Boolean =
        text.isNotEmpty() && text.length <= StickerRefLimits.MAX_KEY_LENGTH &&
            isAlphanumeric(text.first()) && isAlphanumeric(text.last()) && !text.contains("..") &&
            text.all { isAlphanumeric(it) || it == '.' || it == '_' || it == '-' }

    /** `^[a-z][a-zA-Z0-9]*$`, au plus `MAX_SLOT_NAME_LENGTH` : le nom d'une zone. */
    fun isSlotName(text: String): Boolean =
        text.isNotEmpty() && text.length <= StickerRefLimits.MAX_SLOT_NAME_LENGTH && isLower(text.first()) &&
            text.all(::isAlphanumeric)

    /** `^[a-z]{2,3}$` : la langue de la variante que l'expéditeur a vue. */
    fun isLanguage(text: String): Boolean = text.length in 2..3 && text.all(::isLower)

    /** `^[0-9a-f]{n}$`. */
    fun isLowerHex(text: String, count: Int): Boolean =
        text.length == count && text.all { isDigit(it) || it in 'a'..'f' }

    /** `^[A-Za-z0-9._~-]+$`, au plus `MAX_PROVIDER_SLUG_LENGTH`, jamais seulement des points. */
    fun isProviderSlug(text: String): Boolean =
        text.isNotEmpty() && text.length <= StickerRefLimits.MAX_PROVIDER_SLUG_LENGTH && !text.all { it == '.' } &&
            text.all { isAlphanumeric(it) || it == '.' || it == '_' || it == '~' || it == '-' }
}
