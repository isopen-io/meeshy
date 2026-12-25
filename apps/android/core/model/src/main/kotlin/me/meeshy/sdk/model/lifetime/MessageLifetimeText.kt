package me.meeshy.sdk.model.lifetime

import me.meeshy.sdk.model.SystemNoticeText

/**
 * Une durée de vie dans la langue du lecteur : « 1 h 30 min », « ≈ 2 mois 9 jours ». Mêmes mots que `formatMessageLifetime`
 * (`packages/shared/utils/conversation-preview-strings.ts`) dans les sept langues ; la forme courte abrège les jours
 * (« 7 j ») comme les gabarits `unit.day` de ce catalogue. Le nombre ne quitte jamais son unité en fin de ligne.
 */
object MessageLifetimeText {

    /** Le mot d'une unité pour un nombre, `{n}` à la place du nombre quand la langue l'écrit. */
    private fun interface Word {
        fun templateFor(count: Long): String
    }

    private data class Words(
        val year: Word,
        val month: Word,
        val day: Word,
        val shortDay: Word,
        val hour: Word,
        val shortHour: Word,
        val minute: Word,
    )

    private fun always(unit: String) = Word { "$NUMBER$NO_BREAK$unit" }

    private fun counted(one: String, other: String) = Word { count -> "$NUMBER$NO_BREAK${if (count == 1L) one else other}" }

    /** L'arabe : le singulier et le duel se passent du nombre, puis 3 à 10, 11 à 99 et les centaines rondes. */
    private fun arabic(one: String, two: String, few: String, many: String, other: String) = Word { count ->
        when {
            count == 1L -> one
            count == 2L -> two
            count % 100 in 3..10 -> "$NUMBER$NO_BREAK$few"
            count % 100 in 11..99 -> "$NUMBER$NO_BREAK$many"
            else -> "$NUMBER$NO_BREAK$other"
        }
    }

    private val WORDS: Map<String, Words> = mapOf(
        "fr" to Words(counted("an", "ans"), always("mois"), counted("jour", "jours"), always("j"), always("h"), always("h"), always("min")),
        "en" to Words(counted("year", "years"), counted("month", "months"), counted("day", "days"), always("d"), always("hr"), always("h"), always("min")),
        "es" to Words(counted("año", "años"), counted("mes", "meses"), counted("día", "días"), always("d"), always("h"), always("h"), always("min")),
        "pt" to Words(counted("ano", "anos"), counted("mês", "meses"), counted("dia", "dias"), always("d"), always("h"), always("h"), always("min")),
        "de" to Words(counted("Jahr", "Jahre"), counted("Monat", "Monate"), counted("Tag", "Tage"), always("T."), always("Std."), always("Std."), always("Min.")),
        "it" to Words(counted("anno", "anni"), counted("mese", "mesi"), counted("giorno", "giorni"), always("g"), always("h"), always("h"), always("min")),
        "ar" to Words(
            year = arabic("سنة", "سنتان", "سنوات", "سنة", "سنة"),
            month = arabic("شهر", "شهران", "أشهر", "شهرًا", "شهر"),
            day = arabic("يوم", "يومان", "أيام", "يومًا", "يوم"),
            shortDay = always("ي"),
            hour = always("س"),
            shortHour = always("س"),
            minute = always("د"),
        ),
    )

    /** La durée telle qu'une phrase la dit ; `null` pour ce qui n'est pas une durée. */
    fun full(seconds: Long, language: String?): String? = spell(seconds, language, short = false)

    /** La durée telle qu'une puce ou l'en-tête la montre : « 1 h », « 7 j », « 1 mois ». */
    fun short(seconds: Long, language: String?): String? = spell(seconds, language, short = true)

    private fun spell(seconds: Long, language: String?, short: Boolean): String? {
        val spelled = MessageLifetime.partsOfSeconds(seconds) ?: return null
        val words = WORDS.getValue(SystemNoticeText.normalizedLanguage(language))
        val text = spelled.parts.joinToString(" ") { part ->
            words.wordOf(part.unit, short).templateFor(part.value).replace(NUMBER, part.value.toString())
        }
        return if (spelled.approximate) "≈$NO_BREAK$text" else text
    }

    private fun Words.wordOf(unit: MessageLifetimeUnit, short: Boolean): Word = when (unit) {
        MessageLifetimeUnit.YEAR -> year
        MessageLifetimeUnit.MONTH -> month
        MessageLifetimeUnit.DAY -> if (short) shortDay else day
        MessageLifetimeUnit.HOUR -> if (short) shortHour else hour
        MessageLifetimeUnit.MINUTE -> minute
    }

    private const val NUMBER = "{n}"
    private const val NO_BREAK = '\u00A0'
}
