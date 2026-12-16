package me.meeshy.sdk.model.sticker.ref

import me.meeshy.sdk.lang.LanguageCodeNormalizer

/** Ce que la règle du Prisme lit d'une variante : sa langue, ou `*` pour toutes. */
interface StickerLanguageVariant {
    val lang: String
}

/**
 * **La variante servie à un lecteur (#23141, #23225)** — `resolveStickerVariant` du shared, par la règle du Prisme :
 * la première langue de son prisme que l'item sert, sinon la langue de l'expéditeur, sinon la variante `*`, sinon
 * rien. Jamais « la première variante trouvée », jamais un repli sur le français. Les langues se comparent en forme
 * canonique (`normalizeLanguageForDedup`).
 */
object StickerVariantResolver {

    /** La langue de la variante d'un item dont le dessin ne dépend pas de la langue. */
    const val ANY_LANGUAGE = "*"

    fun <V : StickerLanguageVariant> variant(variants: List<V>, prism: List<String>, senderLang: String?): V? {
        val languages = (prism + (senderLang ?: "")).mapNotNull(::servable)
        for (language in languages) {
            variants.firstOrNull { it.lang != ANY_LANGUAGE && LanguageCodeNormalizer.normalizeForDedup(it.lang) == language }
                ?.let { return it }
        }
        return variants.firstOrNull { it.lang == ANY_LANGUAGE }
    }

    private fun servable(code: String): String? {
        if (code.isEmpty()) return null
        val language = LanguageCodeNormalizer.normalizeForDedup(code)
        return language.takeUnless { it.isEmpty() || it == ANY_LANGUAGE }
    }
}
