package me.meeshy.sdk.model.composer

import java.text.Normalizer
import java.time.LocalDate
import java.time.Month
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

/** Ce que la grille garde de la pellicule (iOS `RecentMediaFilter`). */
enum class RecentMediaFilter { ALL, FAVORITES, VIDEOS, IMAGES }

/** Ce qu'une recherche de la Galerie désigne : un filtre, un album, ou une période où la grille saute (fin exclue). */
sealed interface RecentMediaSearchMatch {
    data class Filter(val filter: RecentMediaFilter) : RecentMediaSearchMatch
    data class Album(val name: String) : RecentMediaSearchMatch
    data class Period(val startSeconds: Long, val endSeconds: Long) : RecentMediaSearchMatch
}

/**
 * **La recherche de la Galerie** (#25161, iOS `RecentMediaSearch`) : « mai 2025 », « 2024 », « vidéos », « Vacances ». Une date
 * l'emporte, puis un filtre, puis un nom d'album. Casse et accents ne comptent pas ; trois lettres suffisent.
 */
object RecentMediaSearch {
    private const val MINIMUM_PREFIX = 3
    private val MARKS = Regex("\\p{Mn}+")
    private val WORD = Regex("[\\p{L}\\p{N}]+")
    private val YEARS = 1900..2200

    fun match(
        query: String,
        filterNames: Map<RecentMediaFilter, String>,
        albums: List<String>,
        locale: Locale,
        zone: ZoneId = ZoneId.systemDefault(),
        today: LocalDate = LocalDate.now(zone),
    ): RecentMediaSearchMatch? {
        val folded = fold(query)
        if (folded.isEmpty()) return null
        period(folded, locale, zone, today)?.let { return it }
        if (folded.length < MINIMUM_PREFIX) return null
        filterNames.entries.firstOrNull { fold(it.value).startsWith(folded) }?.let { return RecentMediaSearchMatch.Filter(it.key) }
        return albums.firstOrNull { fold(it).startsWith(folded) }?.let(RecentMediaSearchMatch::Album)
    }

    private fun fold(text: String): String =
        Normalizer.normalize(text, Normalizer.Form.NFKD).replace(MARKS, "").lowercase(Locale.ROOT).trim()

    /** Une année, un mois (le dernier passé), ou les deux. */
    private fun period(folded: String, locale: Locale, zone: ZoneId, today: LocalDate): RecentMediaSearchMatch? {
        val words = WORD.findAll(folded).map { it.value }.toList()
        val year = words.firstNotNullOfOrNull { word -> word.toIntOrNull()?.takeIf { it in YEARS } }
        val month = words.firstNotNullOfOrNull { monthOf(it, locale) }
        return when {
            month != null -> {
                val latest = if (month.value <= today.monthValue) today.year else today.year - 1
                between(YearMonth.of(year ?: latest, month), months = 1, zone)
            }
            year != null -> between(YearMonth.of(year, Month.JANUARY), months = 12, zone)
            else -> null
        }
    }

    private fun monthOf(word: String, locale: Locale): Month? {
        if (word.length < MINIMUM_PREFIX || word.toIntOrNull() != null) return null
        return Month.entries.firstOrNull { month ->
            listOf(TextStyle.FULL, TextStyle.FULL_STANDALONE).any { fold(month.getDisplayName(it, locale)).startsWith(word) }
        }
    }

    private fun between(start: YearMonth, months: Long, zone: ZoneId): RecentMediaSearchMatch.Period = RecentMediaSearchMatch.Period(
        startSeconds = start.atDay(1).atStartOfDay(zone).toEpochSecond(),
        endSeconds = start.plusMonths(months).atDay(1).atStartOfDay(zone).toEpochSecond(),
    )
}

/** **La loi de la pellicule lue par rangs** (iOS `RecentMediaRollLaw`), du plus récent au plus ancien. */
object RecentMediaRollLaw {
    /** Le premier rang daté avant [endSeconds], par dichotomie : une quinzaine de lectures pour 30 000 médias ; `null` si aucun. */
    fun landing(count: Int, endSeconds: Long, dateSeconds: (Int) -> Long): Int? {
        var low = 0
        var high = count
        while (low < high) {
            val middle = (low + high) / 2
            if (dateSeconds(middle) < endSeconds) high = middle else low = middle + 1
        }
        return low.takeIf { it < count }
    }
}
