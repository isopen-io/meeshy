package me.meeshy.sdk.model.motion

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La lecture d'Activity Recognition (Play Services) en mode du contrat (#18742) : une ENTRÉE confirme un mode. */
class ActivityRecognitionMappingTest {
    private val map = ActivityRecognitionMapping

    @Test
    fun `chaque activite suivie a son mode, transit n'existe pas sur Android`() {
        assertThat(map.modeOf(map.IN_VEHICLE)).isEqualTo(MotionMode.AUTOMOTIVE)
        assertThat(map.modeOf(map.ON_BICYCLE)).isEqualTo(MotionMode.CYCLING)
        assertThat(map.modeOf(map.WALKING)).isEqualTo(MotionMode.WALKING)
        assertThat(map.modeOf(map.RUNNING)).isEqualTo(MotionMode.WALKING)
        assertThat(map.modeOf(map.ON_FOOT)).isEqualTo(MotionMode.WALKING)
        assertThat(map.modeOf(map.STILL)).isEqualTo(MotionMode.STATIONARY)
        assertThat(map.modeOf(map.TILTING)).isNull()
        assertThat(map.modeOf(map.UNKNOWN)).isNull()
        assertThat(map.TRACKED.map(map::modeOf)).doesNotContain(MotionMode.TRANSIT)
    }

    @Test
    fun `seule une entree confirme un mode, une sortie ne dit rien`() {
        assertThat(map.readingOf(map.IN_VEHICLE, map.TRANSITION_ENTER, 42L)).isEqualTo(MotionReading(MotionMode.AUTOMOTIVE, 42L, confident = true))
        assertThat(map.readingOf(map.IN_VEHICLE, map.TRANSITION_EXIT, 42L)).isNull()
        assertThat(map.readingOf(map.TILTING, map.TRANSITION_ENTER, 42L)).isNull()
    }

    @Test
    fun `l'autorisation ne se demande qu'avec le partage ouvert a quelqu'un, la lecture disponible, et a partir d'Android 10`() {
        assertThat(MotionPermissionRule.shouldRequest(sdkInt = 29, granted = false, readerAvailable = true, sharingEnabled = true, openingForSomeone = true)).isTrue()
        assertThat(MotionPermissionRule.shouldRequest(sdkInt = 28, granted = false, readerAvailable = true, sharingEnabled = true, openingForSomeone = true)).isFalse()
        assertThat(MotionPermissionRule.shouldRequest(sdkInt = 34, granted = true, readerAvailable = true, sharingEnabled = true, openingForSomeone = true)).isFalse()
        assertThat(MotionPermissionRule.shouldRequest(sdkInt = 34, granted = false, readerAvailable = false, sharingEnabled = true, openingForSomeone = true)).isFalse()
        assertThat(MotionPermissionRule.shouldRequest(sdkInt = 34, granted = false, readerAvailable = true, sharingEnabled = false, openingForSomeone = true)).isFalse()
        assertThat(MotionPermissionRule.shouldRequest(sdkInt = 34, granted = false, readerAvailable = true, sharingEnabled = true, openingForSomeone = false)).isFalse()
    }

    @Test
    fun `MOI dit qu'il manque l'autorisation seulement quand le partage est allume et la lecture possible`() {
        assertThat(MotionPermissionRule.showsMissing(sdkInt = 34, granted = false, readerAvailable = true, sharingEnabled = true)).isTrue()
        assertThat(MotionPermissionRule.showsMissing(sdkInt = 28, granted = false, readerAvailable = true, sharingEnabled = true)).isFalse()
        assertThat(MotionPermissionRule.showsMissing(sdkInt = 34, granted = true, readerAvailable = true, sharingEnabled = true)).isFalse()
        assertThat(MotionPermissionRule.showsMissing(sdkInt = 34, granted = false, readerAvailable = false, sharingEnabled = true)).isFalse()
        assertThat(MotionPermissionRule.showsMissing(sdkInt = 34, granted = false, readerAvailable = true, sharingEnabled = false)).isFalse()
    }

    @Test
    fun `une transition datee par l'horloge de demarrage se lit en heure murale, jamais dans le futur`() {
        val second = 1_000_000_000L
        val nowNanos = 500 * second
        val nowMillis = 1_800_000_000_000L
        val readings = ActivityTransitionReadings.of(
            samples = listOf(
                ActivityTransitionSample(map.IN_VEHICLE, map.TRANSITION_EXIT, nowNanos - 90 * second),
                ActivityTransitionSample(map.WALKING, map.TRANSITION_ENTER, nowNanos - 90 * second),
                ActivityTransitionSample(map.TILTING, map.TRANSITION_ENTER, nowNanos - 60 * second),
                ActivityTransitionSample(map.STILL, map.TRANSITION_ENTER, nowNanos + 5 * second),
            ),
            nowElapsedNanos = nowNanos,
            nowMillis = nowMillis,
        )
        assertThat(readings).containsExactly(
            MotionReading(MotionMode.WALKING, nowMillis - 90_000L, confident = true),
            MotionReading(MotionMode.STATIONARY, nowMillis, confident = true),
        ).inOrder()
    }

    @Test
    fun `la demande ne suit que les entrees des activites suivies`() {
        assertThat(ActivityTransitionReadings.requested()).containsExactlyElementsIn(
            map.TRACKED.map { ActivityTransitionSpec(it, map.TRANSITION_ENTER) },
        )
    }
}
