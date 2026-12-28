package me.meeshy.sdk.translation

/**
 * Le carnet des langues retenues (#26727) : la dernière langue écrite dans chaque conversation. Pur et immuable ;
 * [languages] se parcourt dans l'ordre d'écriture (la plus récente en dernier) et, au-delà de [MAX_CONVERSATIONS], la
 * conversation écrite depuis le plus longtemps est oubliée la première. Un code de langue, jamais un texte.
 */
data class ComposeLanguageBook(val languages: Map<String, String> = emptyMap()) {
    fun languageOf(conversationId: String): String? = languages[conversationId]

    fun remembering(conversationId: String, language: String): ComposeLanguageBook {
        if (conversationId.isBlank() || language.isBlank()) return this
        val written = (languages - conversationId) + (conversationId to language)
        return ComposeLanguageBook(written.toList().takeLast(MAX_CONVERSATIONS).toMap())
    }

    companion object {
        /** Le même plafond que le web (`COMPOSE_LANGUAGE_MEMORY_CAP`). */
        const val MAX_CONVERSATIONS: Int = 1000
    }
}
