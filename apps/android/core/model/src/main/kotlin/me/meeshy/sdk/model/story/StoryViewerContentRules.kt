package me.meeshy.sdk.model.story

/**
 * Ce que le lecteur de story DÉRIVE de la langue choisie dans la feuille de traduction (miroir de
 * `StoryReaderContentRules` côté iOS) : fonctions pures.
 */
object StoryViewerContentRules {

    /**
     * Sentinelle « Original » : une story est multilingue par nature (chaque overlay a sa langue d'écriture), donc
     * revenir à l'original ne peut pas passer par la langue d'origine de la story. « Original » VIDE la chaîne : chaque
     * texte retombe sur le sien. Ne peut pas entrer en collision avec un code BCP-47.
     */
    const val ORIGINAL_LANGUAGE_OVERRIDE: String = "__meeshy.original__"

    /** L'override d'exploration passe en tête de la chaîne, sans doublon ; `Original` la vide. */
    fun viewerLanguageChain(base: List<String>, override: String?): List<String> {
        if (override.isNullOrEmpty()) return base
        if (override == ORIGINAL_LANGUAGE_OVERRIDE) return emptyList()
        return listOf(override) + base.filter { it != override }
    }
}
