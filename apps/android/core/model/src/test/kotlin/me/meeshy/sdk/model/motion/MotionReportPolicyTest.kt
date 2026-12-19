package me.meeshy.sdk.model.motion

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Quand MON téléphone rapporte son mode (#18742) : changement confirmé, dédoublonnage, rappel avant l'expiration. */
class MotionReportPolicyTest {
    private val minute = 60_000L
    private val now = 1_800_000_000_000L

    private fun reading(mode: MotionMode = MotionMode.WALKING, sinceAgo: Long = 2 * minute, confident: Boolean = true) =
        MotionReading(mode, now - sinceAgo, confident)

    private fun sent(mode: MotionMode = MotionMode.WALKING, sentAgo: Long, sinceAgo: Long = 30 * minute) =
        MotionSent(mode, now - sinceAgo, now - sentAgo)

    @Test
    fun `un premier mode confirme part avec son debut`() {
        assertThat(MotionReportPolicy.next(reading(), null, now)).isEqualTo(MotionReport(MotionMode.WALKING, now - 2 * minute))
    }

    @Test
    fun `une confiance basse ou aucune lecture ne fait rien partir`() {
        assertThat(MotionReportPolicy.next(reading(confident = false), null, now)).isNull()
        assertThat(MotionReportPolicy.next(null, sent(sentAgo = 25 * minute), now)).isNull()
    }

    @Test
    fun `un autre mode part aussitot, meme juste apres un envoi`() {
        val decision = MotionReportPolicy.next(reading(MotionMode.AUTOMOTIVE), sent(sentAgo = minute), now)
        assertThat(decision).isEqualTo(MotionReport(MotionMode.AUTOMOTIVE, now - 2 * minute))
    }

    @Test
    fun `le meme mode ne repart qu'au rappel, avec le debut deja dit`() {
        assertThat(MotionReportPolicy.next(reading(), sent(sentAgo = 19 * minute), now)).isNull()
        assertThat(MotionReportPolicy.next(reading(), sent(sentAgo = 20 * minute), now)).isEqualTo(MotionReport(MotionMode.WALKING, now - 30 * minute))
    }

    @Test
    fun `immobile se rappelle toutes les quatre heures, avant les six de l'expiration`() {
        val still = MotionMode.STATIONARY
        assertThat(MotionReportPolicy.next(reading(still), sent(still, sentAgo = 239 * minute), now)).isNull()
        assertThat(MotionReportPolicy.next(reading(still), sent(still, sentAgo = 240 * minute), now)).isNotNull()
        assertThat(MotionReportPolicy.reminderMillis(MotionMode.STATIONARY)).isLessThan(360 * minute)
        assertThat(MotionReportPolicy.reminderMillis(MotionMode.CYCLING)).isLessThan(30 * minute)
    }

    @Test
    fun `le prochain rappel se lit du dernier envoi`() {
        assertThat(MotionReportPolicy.nextReminderAt(sent(sentAgo = 5 * minute))).isEqualTo(now + 15 * minute)
        assertThat(MotionReportPolicy.nextReminderAt(null)).isNull()
    }

    @Test
    fun `un debut trop ancien est ramene sous la limite de la passerelle, un debut futur a maintenant`() {
        val old = MotionReportPolicy.next(reading(MotionMode.STATIONARY, sinceAgo = 3 * 24 * 60 * minute), null, now)
        assertThat(now - old!!.sinceMillis).isLessThan(24 * 60 * minute)
        assertThat(MotionReportPolicy.next(reading(sinceAgo = -5 * minute), null, now)?.sinceMillis).isEqualTo(now)
    }

    @Test
    fun `rien ne part hors session ni partage coupe ou inconnu`() {
        assertThat(MotionReportPolicy.mayReport(signedIn = true, sharingEnabled = true)).isTrue()
        assertThat(MotionReportPolicy.mayReport(signedIn = true, sharingEnabled = false)).isFalse()
        assertThat(MotionReportPolicy.mayReport(signedIn = true, sharingEnabled = null)).isFalse()
        assertThat(MotionReportPolicy.mayReport(signedIn = false, sharingEnabled = true)).isFalse()
    }

    @Test
    fun `le registre retient l'envoi pris, oublie un refus a retenter, et lache un rapport que la passerelle ne prendra jamais`() {
        val report = MotionReport(MotionMode.CYCLING, now - minute)
        assertThat(MotionReportPolicy.afterSend(null, report, MotionSendOutcome.ACCEPTED, now)).isEqualTo(MotionSent(MotionMode.CYCLING, now - minute, now))
        assertThat(MotionReportPolicy.afterSend(null, report, MotionSendOutcome.DROPPED, now)).isEqualTo(MotionSent(MotionMode.CYCLING, now - minute, now))
        val previous = sent(sentAgo = 25 * minute)
        assertThat(MotionReportPolicy.afterSend(previous, report, MotionSendOutcome.RETRY, now)).isEqualTo(previous)
    }
}
