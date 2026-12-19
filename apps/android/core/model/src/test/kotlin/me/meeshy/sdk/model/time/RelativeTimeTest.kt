package me.meeshy.sdk.model.time

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Behavioural coverage of [RelativeTime.classify] — the pure, locale-agnostic ladder that
 * classifies how long ago a timestamp occurred (mirror of iOS `RelativeTime.classify`, the
 * single source of truth for the thresholds; localized rendering stays UI-side). Asserts
 * every rung, both sides of every threshold boundary, a future/skewed timestamp reading one
 * second and a decades-old timestamp classifying without integer overflow.
 */
class RelativeTimeTest {

    private val reference = 1_700_000_000_000L

    private fun secondsAgo(seconds: Long): Long = reference - seconds * 1_000L
    private fun daysAgo(days: Long): Long = reference - days * 86_400L * 1_000L

    private fun classify(epochMillis: Long) = RelativeTime.classify(epochMillis, reference)

    @Test
    fun sameInstantReadsOneSecond() {
        assertThat(classify(reference)).isEqualTo(RelativeTimeUnit.Seconds(1))
    }

    @Test
    fun subSecondElapsedReadsOneSecond() {
        assertThat(classify(reference - 900L)).isEqualTo(RelativeTimeUnit.Seconds(1))
    }

    @Test
    fun secondsRunFromOneToFiftyNine() {
        assertThat(classify(secondsAgo(25))).isEqualTo(RelativeTimeUnit.Seconds(25))
        assertThat(classify(secondsAgo(59))).isEqualTo(RelativeTimeUnit.Seconds(59))
    }

    @Test
    fun minutesStartAtSixtySecondsAndFloor() {
        assertThat(classify(secondsAgo(60))).isEqualTo(RelativeTimeUnit.Minutes(1))
        assertThat(classify(secondsAgo(119))).isEqualTo(RelativeTimeUnit.Minutes(1))
        assertThat(classify(secondsAgo(3_599))).isEqualTo(RelativeTimeUnit.Minutes(59))
    }

    @Test
    fun hoursRunFromOneHourUntilADay() {
        assertThat(classify(secondsAgo(3_600))).isEqualTo(RelativeTimeUnit.Hours(1))
        assertThat(classify(secondsAgo(86_399))).isEqualTo(RelativeTimeUnit.Hours(23))
    }

    @Test
    fun daysRunFromOneDayUntilAWeek() {
        assertThat(classify(daysAgo(1))).isEqualTo(RelativeTimeUnit.Days(1))
        assertThat(classify(daysAgo(6))).isEqualTo(RelativeTimeUnit.Days(6))
    }

    @Test
    fun weeksRunFromOneWeekUntilThreeMonths() {
        assertThat(classify(daysAgo(7))).isEqualTo(RelativeTimeUnit.Weeks(1))
        assertThat(classify(daysAgo(13))).isEqualTo(RelativeTimeUnit.Weeks(1))
        assertThat(classify(daysAgo(30))).isEqualTo(RelativeTimeUnit.Weeks(4))
        assertThat(classify(daysAgo(89))).isEqualTo(RelativeTimeUnit.Weeks(12))
    }

    @Test
    fun monthsRunFromThreeMonthsUntilAYearCappedAtEleven() {
        assertThat(classify(daysAgo(90))).isEqualTo(RelativeTimeUnit.Months(3))
        assertThat(classify(daysAgo(200))).isEqualTo(RelativeTimeUnit.Months(6))
        assertThat(classify(daysAgo(364))).isEqualTo(RelativeTimeUnit.Months(11))
    }

    @Test
    fun yearsCountWholeYears() {
        assertThat(classify(daysAgo(365))).isEqualTo(RelativeTimeUnit.Years(1))
        assertThat(classify(daysAgo(800))).isEqualTo(RelativeTimeUnit.Years(2))
    }

    @Test
    fun futureTimestampReadsOneSecond() {
        assertThat(classify(reference + 60_000L)).isEqualTo(RelativeTimeUnit.Seconds(1))
        assertThat(classify(reference + 5L * 365 * 86_400 * 1_000L)).isEqualTo(RelativeTimeUnit.Seconds(1))
    }

    @Test
    fun decadesOldTimestampReachesYearsWithoutOverflow() {
        assertThat(classify(0L)).isEqualTo(RelativeTimeUnit.Years((1_700_000_000L / 86_400L / 365L).toInt()))
    }
}
