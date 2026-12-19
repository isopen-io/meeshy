package me.meeshy.sdk.model.callavailability

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.syncpill.SyncPillGlyph
import org.junit.Test

/** Ce que « dispo pour un appel » DIT et PROPOSE (#18743) : l'heure de fin, l'affichage, le geste, la SyncPill. */
class CallAvailabilityPresentationTest {
    private val paris = ZoneId.of("Europe/Paris")
    private val at1830 = Instant.parse("2026-12-04T17:30:00Z").toEpochMilli()

    @Test
    fun `jusqu'a se dit a l'heure locale du lecteur, au format de sa langue`() {
        assertThat(CallAvailabilityPresentation.untilClock(at1830, paris, Locale.FRANCE, "HH:mm")).isEqualTo("18:30")
        assertThat(CallAvailabilityPresentation.untilClock(at1830, paris, Locale.US, "h:mm a")).isEqualTo("6:30 PM")
        assertThat(CallAvailabilityPresentation.untilClock(at1830, paris, Locale.FRANCE)).isEqualTo("18:30")
    }

    @Test
    fun `un statut ne s'affiche que vivant, et dit combien de temps encore`() {
        val state = CallAvailabilityState("awa", 1_000L, 5_000L)
        assertThat(CallAvailabilityPresentation.visibleFor(state, 4_000L)).isEqualTo(1_000L)
        assertThat(CallAvailabilityPresentation.visibleFor(state, 5_000L)).isNull()
        assertThat(CallAvailabilityPresentation.visibleFor(null, 1L)).isNull()
    }

    @Test
    fun `mon propre statut n'est jamais range comme celui d'un autre`() {
        assertThat(CallAvailabilityPersonRules.shows("awa", "moi")).isTrue()
        assertThat(CallAvailabilityPersonRules.shows("moi", "moi")).isFalse()
        assertThat(CallAvailabilityPersonRules.shows(null, "moi")).isFalse()
        assertThat(CallAvailabilityPersonRules.shows(" ", "moi")).isFalse()
    }

    @Test
    fun `l'interrupteur par personne se propose des Ami, jamais en dessous`() {
        assertThat(CallAvailabilityPersonRules.mayShare(RelationLevel.FRIEND)).isTrue()
        assertThat(CallAvailabilityPersonRules.mayShare(RelationLevel.BLOOD)).isTrue()
        assertThat(CallAvailabilityPersonRules.mayShare(RelationLevel.ACQUAINTANCE)).isFalse()
        assertThat(CallAvailabilityPersonRules.mayShare(RelationLevel.PUBLIC)).isFalse()
    }

    @Test
    fun `le geste propose les deux durees au repos et l'extinction une fois pose`() {
        val own = OwnCallAvailability(1_000L, 5_000L)
        assertThat(CallAvailabilityGesture.of(own = null, nowMillis = 2_000L)).isEqualTo(CallAvailabilityGesture.CHOOSE)
        assertThat(CallAvailabilityGesture.of(own = own, nowMillis = 2_000L)).isEqualTo(CallAvailabilityGesture.END)
        assertThat(CallAvailabilityGesture.of(own = own, nowMillis = 5_000L)).isEqualTo(CallAvailabilityGesture.CHOOSE)
    }

    @Test
    fun `la pose optimiste dure une heure, ou jusqu'a minuit local sans depasser douze heures`() {
        val noon = Instant.parse("2026-12-04T11:00:00Z").toEpochMilli()
        assertThat(CallAvailabilityPresentation.provisionalEnd(CallAvailabilityDuration.HOUR, noon, paris))
            .isEqualTo(Instant.parse("2026-12-04T12:00:00Z").toEpochMilli())
        assertThat(CallAvailabilityPresentation.provisionalEnd(CallAvailabilityDuration.EVENING, noon, paris))
            .isEqualTo(Instant.parse("2026-12-04T23:00:00Z").toEpochMilli())
        val morning = Instant.parse("2026-12-04T06:00:00Z").toEpochMilli()
        assertThat(CallAvailabilityPresentation.provisionalEnd(CallAvailabilityDuration.EVENING, morning, paris))
            .isEqualTo(Instant.parse("2026-12-04T18:00:00Z").toEpochMilli())
    }

    @Test
    fun `ce soir ne se propose que s'il finit vraiment a minuit local`() {
        fun offered(at: String) = CallAvailabilityPresentation.eveningOffered(Instant.parse(at).toEpochMilli(), paris)
        assertThat(offered("2026-12-04T11:00:00Z")).isTrue()
        assertThat(offered("2026-12-04T22:30:00Z")).isTrue()
        assertThat(offered("2026-12-04T23:05:00Z")).isFalse()
        assertThat(offered("2026-12-04T08:00:00Z")).isFalse()
    }

    @Test
    fun `l'annonce defile, disparait, et ne revient jamais pour le meme evenement`() {
        val id = CallAvailabilityPillAnnouncements.availableId("awa", 1_000L)
        val shown = CallAvailabilityPillAnnouncements().announce(id, "awa", "Awa est dispo pour un appel", nowMs = 0L)
        assertThat(shown.entries().single().glyph).isEqualTo(SyncPillGlyph.CALL_AVAILABILITY)
        assertThat(shown.announce(id, "awa", "Awa est dispo pour un appel", nowMs = 10L)).isEqualTo(shown)
        val gone = shown.expire(CallAvailabilityPillAnnouncements.VISIBLE_MS)
        assertThat(gone.items).isEmpty()
        assertThat(gone.announce(id, "awa", "Awa est dispo pour un appel", nowMs = 0L).items).isEmpty()
        assertThat(CallAvailabilityPillAnnouncements().announce("x", "awa", " ", 0L).items).isEmpty()
        assertThat(shown.nextExpiryMs()).isEqualTo(CallAvailabilityPillAnnouncements.VISIBLE_MS)
    }
}
