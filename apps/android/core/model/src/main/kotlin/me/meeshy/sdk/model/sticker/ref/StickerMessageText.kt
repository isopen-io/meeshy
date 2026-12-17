package me.meeshy.sdk.model.sticker.ref

import me.meeshy.sdk.lang.LanguageCodeNormalizer

/** Ce que le texte d'un message lit de l'item cité : ses zones, dans leur ordre, et ses titres par langue. */
data class StickerTextItem<Z : StickerTextItemZone>(val zones: List<Z>, val titles: Map<String, String>)

/**
 * Le texte qu'un message sticker recopie. `lang` : la langue du titre servi ; `null` quand le texte vient des zones
 * ou d'une description, dont la langue se détecte.
 */
data class StickerMessageText(val text: String, val lang: String?)

/** Les textes des zones se joignent dans l'ordre des zones de l'item. */
const val STICKER_ZONE_TEXT_SEPARATOR = "\n"

/**
 * La référence se LIT-elle contre son item ? Chaque texte remplit une zone de même clé et n'excède pas la longueur de
 * CETTE zone, en unités UTF-16 ; sans texte, toute référence se lit. La mise en page ne se rejuge pas ici.
 */
fun PackStickerRef.matches(zones: List<StickerSlotLength>): Boolean = slots.all { (slot, text) ->
    val zone = zones.firstOrNull { it.slot == slot } ?: return@all false
    text.length <= zone.maxLength
}

/**
 * La référence loge-t-elle dans son item, à l'ENVOI ? Elle s'y lit, et la mise en page partagée pose chaque texte
 * entier dans SA zone, sans « … ».
 */
fun <Z> PackStickerRef.fits(zones: List<Z>): Boolean where Z : StickerSlotLength, Z : StickerTextFrame =
    matches(zones) && slots.all { (slot, text) ->
        val zone = zones.firstOrNull { it.slot == slot } ?: return@all false
        StickerTextLayout.fit(text, zone) != null
    }

/**
 * Le texte qu'un message sticker recopie dans `content` (hors E2EE) — `stickerMessageText` du shared : ce que
 * montrent les zones d'un item de pack, sinon son titre dans la langue de l'expéditeur puis dans les langues d'un
 * pack, dans LEUR ordre ; la description d'un sticker de bibliothèque si elle suit la loi d'un repli ; rien pour un
 * emoji, un média de fournisseur, ni une référence qui ne loge pas dans son item. Il sert au Prisme, à la recherche,
 * à la notification, au signalement et au libellé d'accessibilité.
 */
fun <Z : StickerTextItemZone> StickerRef.messageText(item: StickerTextItem<Z>?, description: String?, senderLang: String): StickerMessageText? =
    when (this) {
        is PackStickerRef -> item?.takeIf { fits(it.zones) }?.let { packMessageText(it, senderLang) }
        is UserStickerRef -> description
            ?.takeIf { StickerTextLaw.isFilledStickerText(it, StickerRefLimits.MAX_ALT_LENGTH) }
            ?.let { StickerMessageText(it, null) }
        is EmojiStickerRef, is ProviderMediaRef -> null
    }

private fun <Z : StickerTextItemZone> PackStickerRef.packMessageText(item: StickerTextItem<Z>, senderLang: String): StickerMessageText? {
    val shown = item.zones.map { slots[it.slot] ?: it.defaultText }.filterNot(StickerTextLaw::isBlank)
    if (shown.isNotEmpty()) return StickerMessageText(shown.joinToString(STICKER_ZONE_TEXT_SEPARATOR), null)
    val languages = listOf(LanguageCodeNormalizer.normalizeForDedup(senderLang)) + StickerRefLimits.PACK_LANGUAGES
    return languages.firstNotNullOfOrNull { language ->
        item.titles[language]?.takeUnless(StickerTextLaw::isBlank)?.let { StickerMessageText(it, language) }
    }
}
