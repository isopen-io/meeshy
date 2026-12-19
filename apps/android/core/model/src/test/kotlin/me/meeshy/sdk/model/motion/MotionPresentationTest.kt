package me.meeshy.sdk.model.motion

import com.google.common.truth.Truth.assertThat
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.Locale
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

/** Ce que le mode d'un Sang DIT (#18742) et quand l'appel avertit « peut-être au volant » (ACT-02, #18754). */
class MotionPresentationTest {
    private val zone = ZoneId.of("Europe/Paris")
    private val now = ZonedDateTime.of(2026, 11, 30, 16, 0, 0, 0, zone).toInstant().toEpochMilli()
    private val minute = 60_000L

    private fun since(mode: MotionMode, minutesAgo: Long) = MotionPresentation.since(mode, now - minutesAgo * minute, now, zone, Locale.FRANCE)

    @Test
    fun `sous une heure, les minutes, jamais moins d'une`() {
        assertThat(since(MotionMode.WALKING, 10)).isEqualTo(MotionSince.Minutes(10))
        assertThat(since(MotionMode.STATIONARY, 59)).isEqualTo(MotionSince.Minutes(59))
        assertThat(MotionPresentation.since(MotionMode.CYCLING, now + 30_000L, now, zone, Locale.FRANCE)).isEqualTo(MotionSince.Minutes(1))
    }

    @Test
    fun `en mouvement au-dela d'une heure, les heures et les minutes`() {
        assertThat(since(MotionMode.AUTOMOTIVE, 80)).isEqualTo(MotionSince.Hours(1, 20))
        assertThat(since(MotionMode.TRANSIT, 120)).isEqualTo(MotionSince.Hours(2, 0))
    }

    @Test
    fun `immobile au-dela d'une heure, l'heure du debut au format de la locale`() {
        assertThat(since(MotionMode.STATIONARY, 115)).isEqualTo(MotionSince.Clock("14:05"))
    }

    @Test
    fun `l'avertissement au volant ne vaut que pour un etat automotive servi et non expire`() {
        val driving = MotionState("awa", MotionMode.AUTOMOTIVE, now - 12 * minute, now + minute)
        assertThat(MotionCallWarning.shouldWarn(driving, now)).isTrue()
        assertThat(MotionCallWarning.shouldWarn(driving.copy(expiresAtMillis = now), now)).isFalse()
        assertThat(MotionCallWarning.shouldWarn(driving.copy(mode = MotionMode.TRANSIT), now)).isFalse()
        assertThat(MotionCallWarning.shouldWarn(driving.copy(mode = MotionMode.CYCLING), now)).isFalse()
        assertThat(MotionCallWarning.shouldWarn(null, now)).isFalse()
    }

    @Test
    fun `depuis la liste, l'avertissement lit le pair dans le roster servi, jamais moi ni un inconnu`() {
        val driving = MotionState("awa", MotionMode.AUTOMOTIVE, now - 12 * minute, now + minute)
        val roster = MotionRoster(byUser = mapOf("awa" to driving, "me" to driving.copy(userId = "me")))
        assertThat(MotionCallWarning.shouldWarnBeforeCalling(roster, viewerId = "me", userId = "awa", nowMillis = now)).isTrue()
        assertThat(MotionCallWarning.shouldWarnBeforeCalling(roster, viewerId = "me", userId = "me", nowMillis = now)).isFalse()
        assertThat(MotionCallWarning.shouldWarnBeforeCalling(roster, viewerId = "me", userId = "bob", nowMillis = now)).isFalse()
        assertThat(MotionCallWarning.shouldWarnBeforeCalling(roster, viewerId = "me", userId = null, nowMillis = now)).isFalse()
        assertThat(MotionCallWarning.shouldWarnBeforeCalling(roster, viewerId = "me", userId = "awa", nowMillis = now + minute)).isFalse()
    }

    @Test
    fun `le partage ne se propose qu'au Sang, jamais coche sous la coupure globale, jamais pour moi`() {
        assertThat(MotionPersonRules.mayShare(RelationLevel.BLOOD)).isTrue()
        assertThat(MotionPersonRules.mayShare(RelationLevel.CLOSE)).isFalse()
        assertThat(MotionPersonRules.checked(shared = true, globalOn = false)).isFalse()
        assertThat(MotionPersonRules.checked(shared = true, globalOn = true)).isTrue()
        assertThat(MotionPersonRules.checked(shared = false, globalOn = true)).isFalse()
        assertThat(MotionPersonRules.shows("me", "me")).isFalse()
        assertThat(MotionPersonRules.shows("awa", "me")).isTrue()
        assertThat(MotionPersonRules.shows(" ", "me")).isFalse()
    }

    @Test
    fun `un etat reste affichable jusqu'a son expiration seulement`() {
        val walking = MotionState("awa", MotionMode.WALKING, now, now + 5 * minute)
        assertThat(MotionPresentation.visibleFor(walking, now)).isEqualTo(5 * minute)
        assertThat(MotionPresentation.visibleFor(walking, now + 5 * minute)).isNull()
        assertThat(MotionPresentation.visibleFor(null, now)).isNull()
    }
}
