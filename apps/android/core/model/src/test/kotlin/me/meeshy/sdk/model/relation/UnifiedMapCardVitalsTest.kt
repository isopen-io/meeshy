package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import me.meeshy.sdk.model.UserPresence
import me.meeshy.sdk.model.callavailability.CallAvailabilityState
import me.meeshy.sdk.model.dailyactivity.DailyActivityContract
import me.meeshy.sdk.model.dailyactivity.DailyActivityState
import me.meeshy.sdk.model.unwell.UnwellState
import org.junit.Test

/**
 * LES SIGNAUX DE VIE DE LA PLAQUE (#25270), miroir de `UnifiedMapCardVitals` (iOS, #25267) : malaise d'abord, puis dispo
 * pour un appel, pas du jour et dernière présence. Rien de ce que le cercle ferme (même resté en cache), rien d'échu, jamais
 * zéro pas, et « vu il y a » seulement d'une date SERVIE, hors ligne.
 */
class UnifiedMapCardVitalsTest {
    private val now = 1_800_000_000_000L
    private val minute = 60_000L

    private fun unwell(expiresAt: Long = now + 60 * minute) = UnwellState("awa", sinceMillis = now - 30 * minute, expiresAtMillis = expiresAt)

    private fun available(until: Long = now + 60 * minute) = CallAvailabilityState("awa", sinceMillis = now - 10 * minute, untilMillis = until)

    private fun steps(count: Int) = DailyActivityState(
        userId = "awa",
        day = "2027-01-15",
        steps = count,
        distanceMeters = null,
        updatedAtMillis = now,
        expiresAtMillis = now + DailyActivityContract.GRACE_AFTER_MIDNIGHT_MS + 60 * minute,
    )

    private fun iso(millis: Long): String = Instant.ofEpochMilli(millis).toString()

    @Test
    fun `un Sang servi de tout dit malaise, appel, pas puis derniere presence`() {
        val seen = now - 12 * minute
        val vitals = UnifiedMapCardVitals(
            unwell = unwell(),
            callAvailability = available(),
            activity = steps(6_400),
            presence = UserPresence(isOnline = false, lastActiveAt = iso(seen)),
        )

        assertThat(vitals.shown(RelationLevel.BLOOD, now)).containsExactly(
            UnifiedMapCardVital.Unwell(sinceMillis = now - 30 * minute),
            UnifiedMapCardVital.CallAvailable(untilMillis = now + 60 * minute),
            UnifiedMapCardVital.Steps(6_400),
            UnifiedMapCardVital.LastSeen(seen),
        ).inOrder()
    }

    @Test
    fun `un Ami ne voit que ce que son cercle ouvre, meme reste en cache`() {
        val vitals = UnifiedMapCardVitals(unwell = unwell(), callAvailability = available(), activity = steps(6_400))

        assertThat(vitals.shown(RelationLevel.FRIEND, now))
            .containsExactly(UnifiedMapCardVital.CallAvailable(untilMillis = now + 60 * minute))
    }

    @Test
    fun `un cercle non servi ne montre rien`() {
        val vitals = UnifiedMapCardVitals(unwell = unwell(), callAvailability = available(), activity = steps(6_400))

        assertThat(vitals.shown(null, now)).isEmpty()
    }

    @Test
    fun `un etat echu disparait de lui-meme`() {
        val vitals = UnifiedMapCardVitals(unwell = unwell(expiresAt = now - 1), callAvailability = available(until = now - 1))

        assertThat(vitals.shown(RelationLevel.BLOOD, now)).isEmpty()
    }

    @Test
    fun `zero pas ne dit rien`() {
        assertThat(UnifiedMapCardVitals(activity = steps(0)).shown(RelationLevel.BLOOD, now)).isEmpty()
    }

    @Test
    fun `une personne en ligne n'a pas de vu il y a, le point vert le dit deja`() {
        val vitals = UnifiedMapCardVitals(presence = UserPresence(isOnline = true, lastActiveAt = iso(now - 30_000L)))

        assertThat(vitals.shown(RelationLevel.CLOSE, now)).isEmpty()
    }

    @Test
    fun `sans date servie la plaque ne fabrique aucun vu il y a`() {
        val vitals = UnifiedMapCardVitals(presence = UserPresence(isOnline = false, lastActiveAt = null))

        assertThat(vitals.shown(RelationLevel.FRIEND, now)).isEmpty()
    }

    @Test
    fun `une date servie dans le futur ne se dit pas`() {
        val vitals = UnifiedMapCardVitals(presence = UserPresence(isOnline = false, lastActiveAt = iso(now + 10 * minute)))

        assertThat(vitals.shown(RelationLevel.CLOSE, now)).isEmpty()
    }

    @Test
    fun `seul le malaise prend la couleur d'alerte, la dispo celle du succes`() {
        assertThat(UnifiedMapCardVital.Unwell(now).tone).isEqualTo(UnifiedMapCardVitalTone.ALERT)
        assertThat(UnifiedMapCardVital.CallAvailable(now).tone).isEqualTo(UnifiedMapCardVitalTone.SUCCESS)
        assertThat(UnifiedMapCardVital.Steps(1).tone).isEqualTo(UnifiedMapCardVitalTone.NEUTRAL)
        assertThat(UnifiedMapCardVital.LastSeen(now).tone).isEqualTo(UnifiedMapCardVitalTone.NEUTRAL)
    }

    // Le cœur d'alerte de l'épingle

    @Test
    fun `l'epingle porte le coeur d'alerte d'un malaise vivant, sous un cercle qui l'ouvre`() {
        assertThat(UnifiedMapPinUnwell.shows(unwell(), SharedLocationCircle.BLOOD, now)).isTrue()
        assertThat(UnifiedMapPinUnwell.shows(unwell(), SharedLocationCircle.CLOSE, now)).isFalse()
        assertThat(UnifiedMapPinUnwell.shows(unwell(), null, now)).isFalse()
        assertThat(UnifiedMapPinUnwell.shows(unwell(expiresAt = now), SharedLocationCircle.BLOOD, now)).isFalse()
        assertThat(UnifiedMapPinUnwell.shows(null, SharedLocationCircle.BLOOD, now)).isFalse()
    }
}
