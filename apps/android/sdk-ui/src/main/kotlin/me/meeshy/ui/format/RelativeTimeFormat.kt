package me.meeshy.ui.format

import java.time.ZoneId
import java.util.Locale
import me.meeshy.sdk.model.time.RelativeTime
import me.meeshy.sdk.model.time.RelativeTimeUnit

/**
 * The localized wording for each rung of the compact relative-time ladder, supplied by the
 * caller from the app's string resources so [RelativeTimeFormat] stays free of any Android
 * dependency and fully JVM-testable — the same injection pattern as `CallTimeLabel`.
 *
 * Each template carries a single `%d` placeholder for the numeric value (e.g. `"%dmin"`). The
 * year has two templates because its unit agrees in number in some languages (`1an` / `2ans`).
 */
data class RelativeTimeStrings(
    val secondsAgo: String,
    val minutesAgo: String,
    val hoursAgo: String,
    val daysAgo: String,
    val weeksAgo: String,
    val monthsAgo: String,
    val yearAgo: String,
    val yearsAgo: String,
)

/**
 * Renders the compact relative-time label shown on conversation rows, feed posts, comments,
 * stories and notification rows — the view-layer wording atop the pure [RelativeTime] classifier.
 *
 * The threshold ladder is not re-implemented here: [short] delegates to [RelativeTime.classify]
 * (the single source of truth) and only maps the returned [RelativeTimeUnit] rung to its
 * localized [RelativeTimeStrings] template, so a future/clock-skewed instant, the exact rung
 * boundaries and the `Long`-arithmetic overflow safety are all inherited rather than duplicated.
 *
 * Mirrors the iOS `RelativeTimeFormatter` short form (`25sec / 43min / 12h / 2j / 12sem /
 * 11mois / 1an`): one number and one unit at every age, never a "now" word nor an absolute date.
 */
object RelativeTimeFormat {

    /**
     * A compact label for [epochMillis] as of [referenceMillis], using [locale] for the digits
     * and [strings] for the localized rung wording. [zone] no longer decides anything since the
     * ladder has no absolute-date rung; it stays in the signature its callers already pass.
     */
    @Suppress("UNUSED_PARAMETER")
    fun short(
        epochMillis: Long,
        referenceMillis: Long,
        zone: ZoneId,
        locale: Locale,
        strings: RelativeTimeStrings,
    ): String = when (val unit = RelativeTime.classify(epochMillis, referenceMillis)) {
        is RelativeTimeUnit.Seconds -> format(strings.secondsAgo, unit.value, locale)
        is RelativeTimeUnit.Minutes -> format(strings.minutesAgo, unit.value, locale)
        is RelativeTimeUnit.Hours -> format(strings.hoursAgo, unit.value, locale)
        is RelativeTimeUnit.Days -> format(strings.daysAgo, unit.value, locale)
        is RelativeTimeUnit.Weeks -> format(strings.weeksAgo, unit.value, locale)
        is RelativeTimeUnit.Months -> format(strings.monthsAgo, unit.value, locale)
        is RelativeTimeUnit.Years ->
            format(if (unit.value == 1) strings.yearAgo else strings.yearsAgo, unit.value, locale)
    }

    private fun format(template: String, value: Int, locale: Locale): String =
        String.format(locale, template, value)
}
