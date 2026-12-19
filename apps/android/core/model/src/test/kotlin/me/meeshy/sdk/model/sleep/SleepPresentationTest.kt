package me.meeshy.sdk.model.sleep

import com.google.common.truth.Truth.assertThat
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.Locale
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.syncpill.SyncPillGlyph
import org.junit.Test

/** Ce que le sommeil d'un Proche DIT (#18740), et quand MON appareil le rapporte. */
class SleepPresentationTest {
    private val paris = ZoneId.of("Europe/Paris")
    private val hour = 3_600_000L

    private fun at(day: Int, h: Int, m: Int): Long = LocalDateTime.of(2026, 11, day, h, m).atZone(paris).toInstant().toEpochMilli()

    @Test
    fun `le debut se dit a l'heure locale du lecteur, au format de sa langue ou de son reglage`() {
        assertThat(SleepPresentation.sinceClock(at(29, 23, 40), paris, Locale.FRENCH)).isEqualTo("23:40")
        assertThat(SleepPresentation.sinceClock(at(30, 7, 5), paris, Locale.US)).isEqualTo("7:05 AM")
        assertThat(SleepPresentation.sinceClock(at(30, 7, 5), paris, Locale.US, pattern = "HH:mm")).isEqualTo("07:05")
    }

    @Test
    fun `un etat se montre jusqu'a son expiration, puis plus rien`() {
        val state = SleepState("awa", SleepStateValue.ASLEEP, 0L, SleepSource.INFERRED, expiresAtMillis = 100L)
        assertThat(SleepPresentation.visibleFor(state, 40L)).isEqualTo(60L)
        assertThat(SleepPresentation.visibleFor(state, 100L)).isNull()
        assertThat(SleepPresentation.visibleFor(null, 0L)).isNull()
    }

    @Test
    fun `le partage se propose des Proche, et mon propre etat ne m'est jamais montre`() {
        assertThat(SleepPersonRules.mayShare(RelationLevel.FRIEND)).isFalse()
        assertThat(SleepPersonRules.mayShare(RelationLevel.CLOSE)).isTrue()
        assertThat(SleepPersonRules.mayShare(RelationLevel.BLOOD)).isTrue()
        assertThat(SleepPersonRules.shows("awa", "me")).isTrue()
        assertThat(SleepPersonRules.shows("me", "me")).isFalse()
        assertThat(SleepPersonRules.shows(" ", "me")).isFalse()
    }

    @Test
    fun `l'interrupteur par personne n'est coche que par un accord stocke, sous l'accord global`() {
        assertThat(SleepPersonRules.checked(shared = true, consentCurrent = true)).isTrue()
        assertThat(SleepPersonRules.checked(shared = true, consentCurrent = false)).isFalse()
        assertThat(SleepPersonRules.checked(shared = false, consentCurrent = true)).isFalse()
    }

    @Test
    fun `une annonce de reveil defile, part a son echeance, ne revient jamais, une par personne`() {
        val first = SleepAnnouncement(SleepAnnouncementKind.WOKE, 5L)
        val second = SleepAnnouncement(SleepAnnouncementKind.WOKE, 9L)
        val shown = SleepPillAnnouncements().announce(SleepPillAnnouncements.idOf("awa", first), "awa", "Awa : réveil à 7:05", 0L)
        assertThat(shown.entries().single().glyph).isEqualTo(SyncPillGlyph.SLEEP)
        val gone = shown.expire(SleepPillAnnouncements.VISIBLE_MS)
        assertThat(gone.items).isEmpty()
        assertThat(gone.announce(SleepPillAnnouncements.idOf("awa", first), "awa", "again", 1L).items).isEmpty()
        val replaced = shown.announce(SleepPillAnnouncements.idOf("awa", second), "awa", "Awa : réveil à 7:09", 1L)
        assertThat(replaced.items.map { it.label }).containsExactly("Awa : réveil à 7:09")
    }

    @Test
    fun `rien ne part sans session ni accord courant`() {
        assertThat(SleepReportPolicy.mayReport(signedIn = true, consentCurrent = true)).isTrue()
        assertThat(SleepReportPolicy.mayReport(signedIn = true, consentCurrent = false)).isFalse()
        assertThat(SleepReportPolicy.mayReport(signedIn = true, consentCurrent = null)).isFalse()
        assertThat(SleepReportPolicy.mayReport(signedIn = false, consentCurrent = true)).isFalse()
    }

    @Test
    fun `seuls les passages posterieurs au dernier envoye partent, dans l'ordre`() {
        val asleep = SleepTransition(SleepStateValue.ASLEEP, at(29, 23, 10))
        val awake = SleepTransition(SleepStateValue.AWAKE, at(30, 7, 5))
        val now = at(30, 7, 6)
        assertThat(SleepReportPolicy.pending(listOf(asleep, awake), lastSent = null, nowMillis = now)).containsExactly(asleep, awake).inOrder()
        assertThat(SleepReportPolicy.pending(listOf(asleep, awake), lastSent = asleep, nowMillis = now)).containsExactly(awake)
        assertThat(SleepReportPolicy.pending(listOf(asleep, awake), lastSent = awake, nowMillis = now)).isEmpty()
    }

    @Test
    fun `une correction manuelle tient lieu de dernier envoi`() {
        val manual = SleepTransition(SleepStateValue.AWAKE, at(30, 1, 0))
        val asleep = SleepTransition(SleepStateValue.ASLEEP, at(29, 23, 10))
        assertThat(SleepReportPolicy.pending(listOf(asleep), lastSent = manual, nowMillis = at(30, 2, 0))).isEmpty()
    }

    @Test
    fun `un passage trop ancien pour la passerelle ne part pas`() {
        val stale = SleepTransition(SleepStateValue.ASLEEP, at(28, 23, 0))
        assertThat(SleepReportPolicy.pending(listOf(stale), lastSent = null, nowMillis = at(28, 23, 0) + 25 * hour)).isEmpty()
        assertThat(SleepReportPolicy.pending(listOf(stale), lastSent = null, nowMillis = at(28, 23, 0) + 23 * hour)).containsExactly(stale)
    }
}
