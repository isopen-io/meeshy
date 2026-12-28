package me.meeshy.sdk.model.chat

import me.meeshy.sdk.translation.TranslationDisplay

/**
 * Ce que toute lecture de messages dit d'elle-même à la passerelle (#26651) : `GET /conversations/:id/messages`, quel que
 * soit son mode (page récente, `before`, `after`, `around`), ne demande que ce que l'app lit.
 *
 * - [LANGUAGES] : les seules traductions, texte et pistes audio, que le lecteur peut se voir proposer. Les autres se lisent
 *   à la demande (`GET /messages/:id/translations`), et celles déjà tenues restent : la fusion les réunit.
 * - [TOTAL] : la page récente renonce au décompte du fil, qu'aucun écran ne lit ; `hasMore` y est alors mesuré.
 *
 * Les fenêtres que `GET /sync?windows=N` joint à la liste se demandent dans les mêmes langues : ce sont les mêmes pages.
 *
 * Une passerelle qui ne connaît pas l'un de ces paramètres l'ignore, et sert la page entière.
 */
object MessageWindowQuery {
    const val LANGUAGES = "languages"
    const val TOTAL = "total"
    const val JOINED_WINDOWS = "windows"

    /** Le plafond du contrat `languages` côté passerelle. */
    const val MAX_LANGUAGES = 20

    private const val UNCOUNTED = "false"
    private const val SEPARATOR = ","

    /** Une lecture par curseur ne compte jamais : seule la page récente a un décompte à décliner. */
    private val cursors = setOf("before", "after", "around")

    /** Les langues du lecteur : celle de l'interface, que « Voir en français » vise, puis celles de son prisme. */
    fun readerLanguages(interfaceLanguage: String?, prism: List<String>): List<String> =
        TranslationDisplay.automaticLanguages(interfaceLanguage, prism).take(MAX_LANGUAGES)

    /** Les langues demandées, telles que la requête les écrit ; `null` : aucune, la page porte toutes les traductions. */
    fun languagesAsked(readerLanguages: List<String>): String? =
        readerLanguages.takeIf { it.isNotEmpty() }?.joinToString(SEPARATOR)

    /**
     * Une page demandée pour [held] porte-t-elle ce qu'un lecteur qui demande [asked] peut se voir proposer ? Une langue
     * GAGNÉE se relit ; une langue quittée, ou rangée autrement, ne fait rien relire. `null` d'un côté ou de l'autre : la
     * page n'a pas été filtrée, ou le lecteur n'est pas encore connu.
     */
    fun covers(held: String?, asked: String?): Boolean =
        held == null || asked == null || held.split(SEPARATOR).containsAll(asked.split(SEPARATOR))

    /** Ce qui s'ajoute à la requête ; un paramètre que l'appelant a déjà posé n'est jamais remplacé. */
    fun additions(method: String, pathSegments: List<String>, named: Set<String>, readerLanguages: List<String>): Map<String, String> {
        val joined = pathSegments.lastOrNull() == "sync" && JOINED_WINDOWS in named
        if (method != "GET" || !(joined || isMessageWindow(pathSegments))) return emptyMap()
        return buildMap {
            if (LANGUAGES !in named) languagesAsked(readerLanguages)?.let { put(LANGUAGES, it) }
            if (!joined && TOTAL !in named && cursors.none { it in named }) put(TOTAL, UNCOUNTED)
        }
    }

    /** `…/conversations/:id/messages`, et aucune des routes qui vivent dessous. */
    private fun isMessageWindow(pathSegments: List<String>): Boolean {
        val route = pathSegments.takeLast(3)
        return route.size == 3 && route[0] == "conversations" && route[1].isNotEmpty() && route[2] == "messages"
    }
}
