package me.meeshy.sdk.model.time

/**
 * One rung of the compact relative-time ladder used by conversation-row, feed, comment, story
 * and notification timestamps. Carries the numeric value but no localized text, so the view
 * layer owns the wording (port of iOS `RelativeTimeUnit`).
 */
public sealed interface RelativeTimeUnit {
    public data class Seconds(val value: Int) : RelativeTimeUnit
    public data class Minutes(val value: Int) : RelativeTimeUnit
    public data class Hours(val value: Int) : RelativeTimeUnit
    public data class Days(val value: Int) : RelativeTimeUnit
    public data class Weeks(val value: Int) : RelativeTimeUnit
    public data class Months(val value: Int) : RelativeTimeUnit
    public data class Years(val value: Int) : RelativeTimeUnit
}

/**
 * Pure, locale-agnostic classification of how long ago a timestamp occurred.
 *
 * The thresholds live here as the single source of truth; rendering (localized unit suffixes)
 * stays in the UI layer so the model holds no presentation strings. Ladder, one number and one
 * unit at every age (#24731): seconds (1–59) → minutes → hours → days (under a week) → weeks
 * (under three months, so 1–12) → months (under a year, capped at 11) → years. Approximations:
 * a month is 30 days, three months 90, a year 365.
 *
 * Mirrors iOS `RelativeTime.classify`. A timestamp that is this very second, in the future or
 * clock-skewed reads one second rather than zero or a negative count, and the whole ladder runs
 * on [Long] arithmetic so a decades-old timestamp (whose elapsed seconds overflow a 32-bit
 * `Int`) still reaches the years rung instead of wrapping to a spurious near rung.
 *
 * [NOW_THRESHOLD_SECONDS], [MONTH_DAYS] and [ABSOLUTE_DAYS] also bound the LONG ladder
 * ([RelativeTimeLongLabel]), which keeps its "now" word and its absolute date.
 */
public object RelativeTime {
    public const val NOW_THRESHOLD_SECONDS: Long = 30L
    public const val MINUTE_SECONDS: Long = 60L
    public const val HOUR_SECONDS: Long = 3_600L
    public const val DAY_SECONDS: Long = 86_400L
    public const val WEEK_DAYS: Long = 7L
    public const val MONTH_DAYS: Long = 30L
    public const val ABSOLUTE_DAYS: Long = 90L
    public const val YEAR_DAYS: Long = 365L
    public const val MAX_MONTHS: Long = 11L

    /**
     * Classifies the instant [epochMillis] relative to [referenceMillis] (the caller's "now").
     * An interval under one second (including a negative one) reads [RelativeTimeUnit.Seconds] of 1.
     */
    public fun classify(epochMillis: Long, referenceMillis: Long): RelativeTimeUnit {
        val seconds = maxOf(1L, (referenceMillis - epochMillis) / 1_000L)
        if (seconds < MINUTE_SECONDS) return RelativeTimeUnit.Seconds(seconds.toInt())
        if (seconds < HOUR_SECONDS) return RelativeTimeUnit.Minutes((seconds / MINUTE_SECONDS).toInt())
        if (seconds < DAY_SECONDS) return RelativeTimeUnit.Hours((seconds / HOUR_SECONDS).toInt())

        val days = seconds / DAY_SECONDS
        if (days < WEEK_DAYS) return RelativeTimeUnit.Days(days.toInt())
        if (days < ABSOLUTE_DAYS) return RelativeTimeUnit.Weeks((days / WEEK_DAYS).toInt())
        if (days < YEAR_DAYS) return RelativeTimeUnit.Months(minOf(MAX_MONTHS, days / MONTH_DAYS).toInt())
        return RelativeTimeUnit.Years((days / YEAR_DAYS).toInt())
    }
}
