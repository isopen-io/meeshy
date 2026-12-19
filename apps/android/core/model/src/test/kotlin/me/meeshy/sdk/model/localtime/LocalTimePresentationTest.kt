package me.meeshy.sdk.model.localtime

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import java.util.Locale
import me.meeshy.sdk.model.syncpill.SyncPillGlyph
import org.junit.Test

/** Ce que l'heure locale d'un Ami DIT (#18739) : quand elle se montre, son heure, son décalage, la ville d'une annonce. */
class LocalTimePresentationTest {

    private val summer = Instant.parse("2026-07-01T18:10:00Z").toEpochMilli()
    private val winter = Instant.parse("2026-01-15T18:10:00Z").toEpochMilli()

    @Test
    fun `l'heure de l'autre ne se montre que quand son decalage differe du mien maintenant`() {
        assertThat(LocalTimePresentation.shownTimeZone(mine = "Europe/Paris", theirs = "Asia/Tokyo", nowMs = summer)).isEqualTo("Asia/Tokyo")
        assertThat(LocalTimePresentation.shownTimeZone(mine = "Europe/Paris", theirs = "Africa/Lagos", nowMs = winter)).isNull()
        assertThat(LocalTimePresentation.shownTimeZone(mine = "Europe/Paris", theirs = "Europe/Berlin", nowMs = summer)).isNull()
        assertThat(LocalTimePresentation.shownTimeZone(mine = "Europe/Paris", theirs = null, nowMs = summer)).isNull()
        assertThat(LocalTimePresentation.shownTimeZone(mine = null, theirs = "Asia/Tokyo", nowMs = summer)).isNull()
    }

    @Test
    fun `l'heure se dit a la minute dans le fuseau de l'autre`() {
        assertThat(LocalTimePresentation.clockText("Asia/Tokyo", summer, Locale.FRANCE, pattern = "HH:mm")).isEqualTo("03:10")
        assertThat(LocalTimePresentation.clockText("Asia/Tokyo", summer, Locale.US, pattern = "h:mm a")).isEqualTo("3:10 AM")
        assertThat(LocalTimePresentation.clockText("Asia/Tokyo", summer, Locale.FRANCE)).contains("10")
        assertThat(LocalTimePresentation.clockText("Nowhere", summer, Locale.FRANCE)).isNull()
    }

    @Test
    fun `le decalage se dit UTC, UTC+9, UTC+5 30 ou UTC-3`() {
        assertThat(LocalTimePresentation.offsetLabel(0)).isEqualTo("UTC")
        assertThat(LocalTimePresentation.offsetLabel(540)).isEqualTo("UTC+9")
        assertThat(LocalTimePresentation.offsetLabel(330)).isEqualTo("UTC+5:30")
        assertThat(LocalTimePresentation.offsetLabel(-180)).isEqualTo("UTC-3")
        assertThat(LocalTimePresentation.offsetLabel(-570)).isEqualTo("UTC-9:30")
        assertThat(LocalTimePresentation.offsetLabelAt("Asia/Tokyo", summer)).isEqualTo("UTC+9")
    }

    @Test
    fun `un fragment de gauche a droite s'isole pour une phrase arabe`() {
        assertThat(LocalTimePresentation.ltrIsolated("UTC+9")).isEqualTo("⁦UTC+9⁩")
    }

    @Test
    fun `la ville d'une annonce est le dernier segment, sans tiret bas`() {
        assertThat(LocalTimePresentation.city("Asia/Tokyo")).isEqualTo("Tokyo")
        assertThat(LocalTimePresentation.city("America/Argentina/Buenos_Aires")).isEqualTo("Buenos Aires")
        assertThat(LocalTimePresentation.city("UTC")).isEqualTo("UTC")
    }

    @Test
    fun `l'horloge avance a la minute pile`() {
        assertThat(LocalTimePresentation.millisToNextMinute(120_000L)).isEqualTo(60_000L)
        assertThat(LocalTimePresentation.millisToNextMinute(125_500L)).isEqualTo(54_500L)
    }

    @Test
    fun `mon propre fuseau ne m'est jamais montre`() {
        assertThat(LocalTimeRules.shows("awa", "me")).isTrue()
        assertThat(LocalTimeRules.shows("me", "me")).isFalse()
        assertThat(LocalTimeRules.shows(null, "me")).isFalse()
        assertThat(LocalTimeRules.shows(" ", "me")).isFalse()
    }

    @Test
    fun `une annonce defile, disparait a son echeance et n'est jamais rejouee`() {
        val announcement = LocalTimeAnnouncement(LocalTimeAnnouncementKind.CHANGED, 5L)
        val id = LocalTimePillAnnouncements.idOf("awa", "Asia/Tokyo", announcement)
        val shown = LocalTimePillAnnouncements().announce(id, "awa", "Awa est maintenant à l'heure de Tokyo", nowMs = 0L)
        val row = shown.entries().single()
        assertThat(row.glyph).isEqualTo(SyncPillGlyph.LOCAL_TIME)
        assertThat(shown.expire(LocalTimePillAnnouncements.VISIBLE_MS).items).isEmpty()
        assertThat(shown.expire(LocalTimePillAnnouncements.VISIBLE_MS).announce(id, "awa", "again", 10L).items).isEmpty()
    }

    @Test
    fun `une nouvelle annonce de la meme personne remplace la precedente`() {
        val first = LocalTimeAnnouncement(LocalTimeAnnouncementKind.CHANGED, 5L)
        val second = LocalTimeAnnouncement(LocalTimeAnnouncementKind.CHANGED, 9L)
        val pills = LocalTimePillAnnouncements()
            .announce(LocalTimePillAnnouncements.idOf("awa", "Asia/Tokyo", first), "awa", "Tokyo", 0L)
            .announce(LocalTimePillAnnouncements.idOf("awa", "Europe/Paris", second), "awa", "Paris", 1L)
        assertThat(pills.items.map { it.label }).containsExactly("Paris")
    }
}
