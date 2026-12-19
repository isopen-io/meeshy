package me.meeshy.sdk.model.unwell

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.syncpill.SyncPillGlyph
import org.junit.Test

/** Ce que « je ne me sens pas bien » DIT et PROPOSE (#18749) : l'heure, l'affichage, l'accord, le geste, la SyncPill. */
class UnwellPresentationTest {
    private val paris = ZoneId.of("Europe/Paris")
    private val at1410 = Instant.parse("2026-11-30T13:10:00Z").toEpochMilli()

    @Test
    fun `depuis se dit a l'heure locale du lecteur, au format de sa langue`() {
        assertThat(UnwellPresentation.sinceClock(at1410, paris, Locale.FRANCE, "HH:mm")).isEqualTo("14:10")
        assertThat(UnwellPresentation.sinceClock(at1410, paris, Locale.US, "h:mm a")).isEqualTo("2:10 PM")
        assertThat(UnwellPresentation.sinceClock(at1410, paris, Locale.FRANCE)).isEqualTo("14:10")
    }

    @Test
    fun `un etat ne s'affiche que vivant, et dit combien de temps encore`() {
        val state = UnwellState("awa", 1_000L, 5_000L)
        assertThat(UnwellPresentation.visibleFor(state, 4_000L)).isEqualTo(1_000L)
        assertThat(UnwellPresentation.visibleFor(state, 5_000L)).isNull()
        assertThat(UnwellPresentation.visibleFor(null, 1L)).isNull()
    }

    @Test
    fun `mon propre etat n'est jamais range comme celui d'un autre`() {
        assertThat(UnwellPersonRules.shows("awa", "moi")).isTrue()
        assertThat(UnwellPersonRules.shows("moi", "moi")).isFalse()
        assertThat(UnwellPersonRules.shows(null, "moi")).isFalse()
        assertThat(UnwellPersonRules.shows(" ", "moi")).isFalse()
    }

    @Test
    fun `le reglage par personne ne se propose qu'au Sang, et ne vaut que sous l'accord courant`() {
        assertThat(UnwellPersonRules.mayShare(RelationLevel.BLOOD)).isTrue()
        assertThat(UnwellPersonRules.mayShare(RelationLevel.CLOSE)).isFalse()
        assertThat(UnwellPersonRules.checked(shared = true, consentCurrent = true)).isTrue()
        assertThat(UnwellPersonRules.checked(shared = true, consentCurrent = false)).isFalse()
    }

    @Test
    fun `l'accord se lit en cinq etats, le mineur l'emporte`() {
        assertThat(UnwellConsentView.of(null, minorRefused = false)).isEqualTo(UnwellConsentView.UNKNOWN)
        assertThat(UnwellConsentView.of(UnwellConsent(null, null, "v2"), minorRefused = false)).isEqualTo(UnwellConsentView.NEEDED)
        assertThat(UnwellConsentView.of(UnwellConsent("t", "v1", "v2"), minorRefused = false)).isEqualTo(UnwellConsentView.STALE)
        assertThat(UnwellConsentView.of(UnwellConsent("t", "v2", "v2"), minorRefused = false)).isEqualTo(UnwellConsentView.GRANTED)
        assertThat(UnwellConsentView.of(UnwellConsent(null, null, "v2"), minorRefused = true)).isEqualTo(UnwellConsentView.MINOR)
    }

    @Test
    fun `le geste declare sous l'accord, ouvre l'accord sans lui, et dit ca va mieux une fois declare`() {
        val own = OwnUnwell(1_000L, 5_000L)
        assertThat(UnwellGesture.of(UnwellConsentView.GRANTED, own = null, nowMillis = 2_000L)).isEqualTo(UnwellGesture.DECLARE)
        assertThat(UnwellGesture.of(UnwellConsentView.GRANTED, own = own, nowMillis = 2_000L)).isEqualTo(UnwellGesture.BETTER)
        assertThat(UnwellGesture.of(UnwellConsentView.GRANTED, own = own, nowMillis = 5_000L)).isEqualTo(UnwellGesture.DECLARE)
        assertThat(UnwellGesture.of(UnwellConsentView.NEEDED, own = null, nowMillis = 2_000L)).isEqualTo(UnwellGesture.OPEN_CONSENT)
        assertThat(UnwellGesture.of(UnwellConsentView.STALE, own = null, nowMillis = 2_000L)).isEqualTo(UnwellGesture.OPEN_CONSENT)
        assertThat(UnwellGesture.of(UnwellConsentView.MINOR, own = null, nowMillis = 2_000L)).isEqualTo(UnwellGesture.NONE)
        assertThat(UnwellGesture.of(UnwellConsentView.UNKNOWN, own = null, nowMillis = 2_000L)).isEqualTo(UnwellGesture.NONE)
        assertThat(UnwellGesture.of(UnwellConsentView.NEEDED, own = own, nowMillis = 2_000L)).isEqualTo(UnwellGesture.BETTER)
    }

    @Test
    fun `l'annonce defile, disparait, et ne revient jamais pour le meme evenement`() {
        val id = UnwellPillAnnouncements.declaredId("awa", 1_000L)
        val shown = UnwellPillAnnouncements().announce(id, "awa", "Awa ne se sent pas bien", nowMs = 0L)
        assertThat(shown.entries().single().glyph).isEqualTo(SyncPillGlyph.UNWELL)
        assertThat(shown.announce(id, "awa", "Awa ne se sent pas bien", nowMs = 10L)).isEqualTo(shown)
        val gone = shown.expire(UnwellPillAnnouncements.VISIBLE_MS)
        assertThat(gone.items).isEmpty()
        assertThat(gone.announce(id, "awa", "Awa ne se sent pas bien", nowMs = 0L).items).isEmpty()
        assertThat(UnwellPillAnnouncements().announce("x", "awa", " ", 0L).items).isEmpty()
    }
}
