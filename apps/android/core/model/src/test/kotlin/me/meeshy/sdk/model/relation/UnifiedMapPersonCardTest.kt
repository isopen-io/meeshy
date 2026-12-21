package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import org.junit.Test

/**
 * LA FICHE D'UNE PERSONNE ET SON TRAIT, SUR ANDROID (#22681) — miroir de `UnifiedMapPersonCardModelTests.swift` (iOS,
 * #22643, #22640) : le temps restant du partage, le trait de moi à la personne choisie, Bring épuisé absent.
 */
class UnifiedMapPersonCardTest {
    private val now = 1_800_000_000_000L
    private val minute = 60_000L

    private fun pin(precision: SharedLocationPrecision = SharedLocationPrecision.EXACT, point: GeoPoint = GeoPoint(48.8606, 2.3376)) =
        SharedLocationPin(
            userId = "awa",
            point = point,
            radiusMeters = 15.0,
            precision = precision,
            circle = SharedLocationCircle.FRIEND,
            name = "Awa",
            initials = "A",
            deadlineMillis = now + 42 * minute,
        )

    // Le temps restant

    @Test
    fun `la fiche dit le temps restant du partage`() {
        val window = UnifiedMapPersonRemaining.of(deadlineMillis = now + 42 * minute, nowMillis = now)

        assertThat(window?.remainingMinutes).isEqualTo(42)
    }

    @Test
    fun `un partage echu ne dit plus rien`() {
        assertThat(UnifiedMapPersonRemaining.of(deadlineMillis = now, nowMillis = now)).isNull()
        assertThat(UnifiedMapPersonRemaining.of(deadlineMillis = now - minute, nowMillis = now)).isNull()
    }

    @Test
    fun `un partage sans echeance ne dit aucun temps restant`() {
        val beyondTheContract = now + SharedLocationContract.MAX_LIFETIME_MS + minute

        assertThat(UnifiedMapPersonRemaining.of(deadlineMillis = beyondTheContract, nowMillis = now)).isNull()
        assertThat(UnifiedMapPersonRemaining.of(deadlineMillis = Long.MAX_VALUE, nowMillis = now)).isNull()
    }

    // Le trait de moi à la personne

    @Test
    fun `le trait relie ma position a la sienne telle que servie, avec sa distance`() {
        val me = GeoPoint(48.8566, 2.3522)
        val trace = UnifiedMapPersonTrace.make(pin(), me)

        assertThat(trace?.from).isEqualTo(me)
        assertThat(trace?.to).isEqualTo(pin().point)
        assertThat(trace?.distance).isInstanceOf(UnifiedMapDistance.Exact::class.java)
    }

    @Test
    fun `vers un partage flou, le trait dit une distance environ, jamais plus fine que la maille`() {
        val trace = UnifiedMapPersonTrace.make(pin(SharedLocationPrecision.CITY), GeoPoint(48.8566, 2.3522))

        assertThat(trace?.distance).isEqualTo(UnifiedMapDistance.Approximate(10_000.0))
    }

    @Test
    fun `sans ma position ou sans personne choisie, aucun trait`() {
        assertThat(UnifiedMapPersonTrace.make(pin(), me = null)).isNull()
        assertThat(UnifiedMapPersonTrace.make(pin = null, me = GeoPoint(48.8566, 2.3522))).isNull()
    }

    // Bring sur la fiche de la carte

    private fun bring(available: Boolean = true, perDay: Int? = 3, remaining: Int? = 2) =
        BringAvailability(userId = "awa", available = available, perDay = perDay, remainingToday = remaining)

    @Test
    fun `Bring se montre quand il est offert et qu'il en reste`() {
        assertThat(UnifiedMapCardBring.isShown(bring(), isRinging = false)).isTrue()
        assertThat(UnifiedMapCardBring.isShown(bring(perDay = null, remaining = null), isRinging = false)).isTrue()
    }

    @Test
    fun `Bring epuise est absent de la fiche, sans cadenas`() {
        assertThat(UnifiedMapCardBring.isShown(bring(remaining = 0), isRinging = false)).isFalse()
    }

    @Test
    fun `un Bring qui sonne reste, meme quota epuise, pour dire qu'il sonne`() {
        assertThat(UnifiedMapCardBring.isShown(bring(remaining = 0), isRinging = true)).isTrue()
    }

    @Test
    fun `un Bring non offert ou pas encore lu est absent`() {
        assertThat(UnifiedMapCardBring.isShown(bring(available = false), isRinging = false)).isFalse()
        assertThat(UnifiedMapCardBring.isShown(null, isRinging = false)).isFalse()
    }
}
