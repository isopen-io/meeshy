package me.meeshy.sdk.model.composer

import java.text.Normalizer
import java.util.Locale

/**
 * **Chercher dans un onglet du panneau d'ajout** (#26246, iOS `ComposerContactQuery`) : sur le téléphone, sans accent ni
 * casse ; chaque mot tapé doit se retrouver dans l'un des textes de la rangée. Un texte vide garde tout.
 */
class ComposerPanelQuery(text: String) {
    private val words: List<String> = fold(text).split(BLANKS).filter(String::isNotEmpty)

    val isEmpty: Boolean get() = words.isEmpty()

    /** [haystack] : ce que [haystack] a replié au chargement de la rangée. */
    fun matches(haystack: String): Boolean = words.all { it in haystack }

    companion object {
        private val BLANKS = Regex("\\s+")
        private val MARKS = Regex("\\p{Mn}+")

        /** Ce qu'une rangée offre à la recherche, replié UNE fois au chargement : un carnet ne se replie pas à chaque lettre. */
        fun haystack(vararg texts: String?): String = fold(texts.filterNotNull().joinToString("\n"))

        private fun fold(text: String): String =
            Normalizer.normalize(text, Normalizer.Form.NFKD).replace(MARKS, "").lowercase(Locale.ROOT)
    }
}

/**
 * Ce que dit une page quand on cherche, la même règle sur chaque onglet (iOS `ComposerPanelSearchOutcome`) : jamais de
 * résultats voisins passés sous silence, jamais de filtre changé sans toucher, jamais « rien » tant qu'on lit encore.
 */
enum class ComposerPanelSearchOutcome {
    /** Des résultats, ou rien de cherché : la liste. */
    LIST,

    /** Rien dans ce filtre, mais ailleurs dans l'onglet : « Chercher partout », le texte gardé. */
    ELSEWHERE,

    /** Rien encore, et une lecture est en cours : on attend sa réponse. */
    READING,

    /** Rien nulle part : effacer la recherche. */
    NOTHING,
    ;

    companion object {
        fun of(isSearching: Boolean, inFilter: Int, isReading: Boolean, inTab: () -> Int): ComposerPanelSearchOutcome = when {
            !isSearching || inFilter > 0 -> LIST
            inTab() > 0 -> ELSEWHERE
            isReading -> READING
            else -> NOTHING
        }
    }
}
