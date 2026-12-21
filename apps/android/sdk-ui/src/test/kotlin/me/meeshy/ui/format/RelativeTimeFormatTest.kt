package me.meeshy.ui.format

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import org.junit.Test

class RelativeTimeFormatTest {

    private val zone = ZoneId.of("UTC")
    private val locale = Locale.ENGLISH
    private val now = Instant.parse("2026-07-01T12:00:00Z").toEpochMilli()

    private val strings = RelativeTimeStrings(
        secondsAgo = "%dsec",
        minutesAgo = "%dmin",
        hoursAgo = "%dh",
        daysAgo = "%dj",
        weeksAgo = "%dsem",
        monthsAgo = "%dmois",
        yearAgo = "%dan",
        yearsAgo = "%dans",
    )

    private fun label(agoMillis: Long): String =
        RelativeTimeFormat.short(
            epochMillis = now - agoMillis,
            referenceMillis = now,
            zone = zone,
            locale = locale,
            strings = strings,
        )

    private val secondMs = 1_000L
    private val minuteMs = 60 * secondMs
    private val hourMs = 60 * minuteMs
    private val dayMs = 24 * hourMs

    @Test
    fun `a just-posted instant reads one second, never zero nor a now word`() {
        assertThat(label(0)).isEqualTo("1sec")
    }

    @Test
    fun `a future or clock-skewed instant reads one second`() {
        val future = RelativeTimeFormat.short(now + 5 * minuteMs, now, zone, locale, strings)
        assertThat(future).isEqualTo("1sec")
    }

    @Test
    fun `a sub-minute age renders the seconds template with the value`() {
        assertThat(label(25 * secondMs)).isEqualTo("25sec")
        assertThat(label(59 * secondMs)).isEqualTo("59sec")
    }

    @Test
    fun `a sub-hour age renders the minutes template`() {
        assertThat(label(43 * minuteMs)).isEqualTo("43min")
        assertThat(label(59 * minuteMs)).isEqualTo("59min")
    }

    @Test
    fun `a same-day age of an hour or more renders the hours template`() {
        assertThat(label(12 * hourMs)).isEqualTo("12h")
    }

    @Test
    fun `an age of some days renders the days template`() {
        assertThat(label(2 * dayMs)).isEqualTo("2j")
    }

    @Test
    fun `weeks run until three months`() {
        assertThat(label(7 * dayMs)).isEqualTo("1sem")
        assertThat(label(89 * dayMs)).isEqualTo("12sem")
    }

    @Test
    fun `months run from three months until a year`() {
        assertThat(label(90 * dayMs)).isEqualTo("3mois")
        assertThat(label(364 * dayMs)).isEqualTo("11mois")
    }

    @Test
    fun `a year or more counts whole years and agrees in number`() {
        assertThat(label(365 * dayMs)).isEqualTo("1an")
        assertThat(label(800 * dayMs)).isEqualTo("2ans")
    }

    @Test
    fun `an old instant never renders an absolute date`() {
        assertThat(label(200 * dayMs)).isEqualTo("6mois")
    }
}
