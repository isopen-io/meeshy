package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.time.Instant

/**
 * LES DATES DU FIL (#11609) — miroir Kotlin de `WireDate` (iOS, #6609) : la passerelle sérialise
 * par `toISOString` et valide ses entrées par `z.string().datetime({ offset: true })`. On écrit
 * donc une date-heure ISO 8601 COMPLÈTE, en UTC, à la milliseconde, arrondie vers le bas, et on
 * relit avec ET sans fractions.
 */
class WireDateTest {

    private val instantMillis = 1_789_464_863_563L

    // region écriture

    @Test
    fun `string writes a UTC date-time with milliseconds`() {
        assertThat(WireDate.string(instantMillis)).isEqualTo("2026-09-15T09:34:23.563Z")
    }

    @Test
    fun `a round second still carries its milliseconds`() {
        assertThat(WireDate.string(1_789_464_863_000L)).isEqualTo("2026-09-15T09:34:23.000Z")
    }

    @Test
    fun `a half second keeps three digits where Instant toString would write one`() {
        assertThat(WireDate.string(1_789_464_863_500L)).isEqualTo("2026-09-15T09:34:23.500Z")
        assertThat(Instant.ofEpochMilli(1_789_464_863_500L).toString()).isEqualTo("2026-09-15T09:34:23.500Z")
        assertThat(Instant.ofEpochMilli(1_789_464_863_000L).toString()).isEqualTo("2026-09-15T09:34:23Z")
    }

    @Test
    fun `the epoch is the cold start string`() {
        assertThat(WireDate.string(0L)).isEqualTo("1970-01-01T00:00:00.000Z")
    }

    @Test
    fun `below the millisecond the date never goes past itself`() {
        val instant = Instant.ofEpochSecond(1_789_464_863L, 563_700_000L)

        assertThat(WireDate.string(instant)).isEqualTo("2026-09-15T09:34:23.563Z")
    }

    @Test
    fun `the last nanosecond of a millisecond stays in that millisecond`() {
        val instant = Instant.ofEpochSecond(1_789_464_863L, 563_999_999L)

        assertThat(WireDate.string(instant)).isEqualTo("2026-09-15T09:34:23.563Z")
    }

    @Test
    fun `before the epoch the rounding still goes down`() {
        val instant = Instant.ofEpochSecond(-1L, 999_500_000L)

        assertThat(WireDate.string(instant)).isEqualTo("1969-12-31T23:59:59.999Z")
    }

    // endregion

    // region lecture

    @Test
    fun `epochMillis reads the milliseconds`() {
        assertThat(WireDate.epochMillis("2026-09-15T09:34:23.563Z")).isEqualTo(instantMillis)
    }

    @Test
    fun `epochMillis reads a date-time without fractions`() {
        assertThat(WireDate.epochMillis("2026-09-15T09:34:23Z")).isEqualTo(1_789_464_863_000L)
    }

    @Test
    fun `epochMillis reads an offset and names the same instant`() {
        assertThat(WireDate.epochMillis("2026-09-15T11:34:23.563+02:00")).isEqualTo(instantMillis)
    }

    @Test
    fun `epochMillis reads finer fractions and rounds them down`() {
        assertThat(WireDate.epochMillis("2026-09-15T09:34:23.563987Z")).isEqualTo(instantMillis)
    }

    @Test
    fun `a time of day alone is not a date`() {
        assertThat(WireDate.epochMillis("03:53:29.563")).isNull()
        assertThat(WireDate.epochMillis("")).isNull()
        assertThat(WireDate.epochMillis("   ")).isNull()
        assertThat(WireDate.epochMillis(null)).isNull()
        assertThat(WireDate.epochMillis("not-a-timestamp")).isNull()
    }

    @Test
    fun `the epoch reads as zero not as absent`() {
        assertThat(WireDate.epochMillis("1970-01-01T00:00:00Z")).isEqualTo(0L)
    }

    @Test
    fun `instant reads what epochMillis reads`() {
        assertThat(WireDate.instant("2026-09-15T09:34:23.563Z")).isEqualTo(Instant.ofEpochMilli(instantMillis))
        assertThat(WireDate.instant("03:53:29.563")).isNull()
    }

    /**
     * #22542 — le fil relit des dates à chaque rangée composée, et `Instant.parse` pesait 0,27 s sur une
     * ouverture tracée au S8. La forme que la passerelle sert se lit sans formateur ; ce qui s'en écarte
     * passe par la lecture générale, et les deux rendent le même instant ou le même refus.
     */
    @Test
    fun `the wire form reads the same instant as the general reader, at every fraction width`() {
        val samples = listOf(
            "2026-09-15T09:34:23Z", "2026-09-15T09:34:23.5Z", "2026-09-15T09:34:23.56Z",
            "2026-09-15T09:34:23.563Z", "2026-09-15T09:34:23.5639Z", "2026-09-15T09:34:23.563987Z",
            "2026-09-15T09:34:23.563987123Z", "1970-01-01T00:00:00.000Z", "1969-12-31T23:59:59.999Z",
            "2024-02-29T23:59:59.999Z", "2000-01-01T00:00:00Z", "1900-03-01T12:00:00Z", "2100-12-31T23:59:59Z",
            "0001-01-01T00:00:00Z", "9999-12-31T23:59:59.999Z",
        )

        val drift = samples.filter { WireDate.epochMillis(it) != Instant.parse(it).toEpochMilli() }

        assertThat(drift).isEmpty()
    }

    @Test
    fun `every day of four years reads like the general reader`() {
        val start = 1_704_067_200_000L
        val drift = (0 until 4 * 366).map { day -> start + day * 86_400_000L + (day * 7_919L) % 86_400_000L }
            .map { WireDate.string(it) }
            .filter { WireDate.epochMillis(it) != Instant.parse(it).toEpochMilli() }

        assertThat(drift).isEmpty()
    }

    @Test
    fun `an impossible wire date is refused like the general reader refuses it`() {
        listOf(
            "2026-02-30T09:34:23.563Z", "2025-02-29T00:00:00Z", "2026-13-01T00:00:00Z", "2026-00-10T00:00:00Z",
            "2026-09-00T00:00:00Z", "2026-09-15T25:00:00Z", "2026-09-15T09:60:00Z", "2026-09-15T09:34:23.Z",
            "2026-09-15T09:34:23.1234567890Z", "2026-9-15T09:34:23Z", "2026-09-15 09:34:23Z", "2026-09-15T09:34:23",
            "2026-09-15T09:34:2xZ", "+2026-09-15T09:34:23Z", "2026-09-15T09:34:23.56aZ",
        ).forEach { value ->
            val general = runCatching { Instant.parse(value).toEpochMilli() }.getOrNull()
            assertThat(WireDate.epochMillis(value)).isEqualTo(general)
        }
    }

    // endregion

    // region aller-retour

    @Test
    fun `every millisecond of a second survives the round trip`() {
        val failures = (0 until 1_000).filter { ms ->
            val millis = 1_789_464_863_000L + ms
            val written = WireDate.string(millis)
            written.length != 24 ||
                !written.endsWith(String.format(".%03dZ", ms)) ||
                WireDate.epochMillis(written) != millis ||
                WireDate.string(WireDate.epochMillis(written)!!) != written
        }

        assertThat(failures).isEmpty()
    }

    // endregion
}
