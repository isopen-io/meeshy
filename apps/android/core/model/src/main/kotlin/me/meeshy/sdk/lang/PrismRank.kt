package me.meeshy.sdk.lang

/**
 * Un rang du Prisme BORNÉ aux contenus écrits dans certaines langues (#26314) : le serveur ouvre l'espagnol vers le
 * français, et rien d'autre. Le rang voyage dans la même liste que les autres ; seuls les résolveurs le relisent.
 * Jumeau de `PrismRank.swift`.
 */
object PrismRank {
    private const val BOUND = '<'
    private const val SEPARATOR = '+'

    /** [target], servie aux seuls contenus écrits dans une langue de [sources]. */
    fun bounded(target: String, sources: List<String>): String = target + BOUND + sources.joinToString(SEPARATOR.toString())

    /** Les langues que ces rangs ouvrent à un contenu écrit en [source], dans l'ordre. Une origine inconnue n'ouvre aucun rang borné. */
    fun admissible(ranks: List<String>, source: String?): List<String> {
        if (ranks.none { BOUND in it }) return ranks
        val origin = source?.takeIf { it.isNotBlank() }?.let(LanguageCodeNormalizer::normalizeForDedup)
        return ranks.mapNotNull { rank ->
            if (BOUND !in rank) return@mapNotNull rank
            val target = rank.substringBefore(BOUND)
            // La langue d'origine garde son RANG : un contenu écrit dans une langue du lecteur arrête la descente.
            target.takeIf {
                origin != null && (LanguageCodeNormalizer.normalizeForDedup(target) == origin || origin in rank.substringAfter(BOUND).split(SEPARATOR))
            }
        }
    }
}
