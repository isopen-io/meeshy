package me.meeshy.sdk.model.contentcard

import me.meeshy.sdk.model.ApiPostTranslationEntry

/**
 * **Les versions du texte d'une carte** (#21338, iOS `ContentCard.TextVersions`) : l'original, ses traductions et la
 * langue que le Prisme du lecteur a servie. La carte n'a pas de contrôle de traduction à elle (retour du porteur du
 * 2026-12-02) : la langue choisie sur les drapeaux du MESSAGE se lit ici ([ContentCard.textIn]). Rien n'est re-résolu :
 * [servedLanguage] se LIT sur le texte que la descente a déjà élu.
 */
data class ContentCardTextVersions(
    val originalLanguage: String?,
    val original: String?,
    /** Langue (en minuscules) → texte traduit non vide. */
    val translations: Map<String, String>,
    val servedLanguage: String?,
) {
    /** Le texte d'une langue : l'original pour sa langue, sinon sa traduction. */
    fun text(language: String): String? {
        val code = language.trim().lowercase()
        return if (code == originalLanguage) original else translations[code]
    }

    companion object {
        val None: ContentCardTextVersions = ContentCardTextVersions(null, null, emptyMap(), null)

        fun of(
            content: String?,
            originalLanguage: String?,
            translations: Map<String, ApiPostTranslationEntry>?,
            servedText: String,
        ): ContentCardTextVersions {
            val original = content?.trim()?.takeIf { it.isNotEmpty() } ?: return None
            val texts = translations.orEmpty().entries
                .mapNotNull { (language, entry) -> entry.text.trim().takeIf { it.isNotEmpty() }?.let { language.lowercase() to it } }
                .toMap()
            val source = originalLanguage?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }
            val served = if (servedText == original) source else texts.entries.firstOrNull { it.value == servedText }?.key
            return ContentCardTextVersions(source, original, texts, served ?: source)
        }
    }
}

/**
 * **La langue que les drapeaux du MESSAGE ont choisie pour sa carte** (#21338, retour du porteur du 2026-12-02) : le
 * panneau secondaire ouvert, sinon la langue montrée quand elle n'est plus celle du Prisme. Au repos (`null`), la
 * description reste celle que le Prisme du lecteur a servie.
 */
object ContentCardTextLanguage {
    fun chosen(activeCode: String?, primaryCode: String?, secondaryCode: String?): String? =
        secondaryCode ?: activeCode?.takeIf { it != primaryCode }
}
