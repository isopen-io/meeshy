package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.motion.MotionMode
import me.meeshy.sdk.model.motion.MotionState
import org.junit.Test

/** La mini-carte du lien (#23522, iso #23520, web #23521) : présente sur une position servie, le mode s'il est servi. */
class LinkWhereTest {
    private val person = "aaaaaaaaaaaaaaaaaaaaaaaa"
    private val now = 1_800_000_000_000L
    private val minute = 60_000L

    private fun pin(motion: SharedLocationMotion? = null, until: Long = 0L) = SharedLocationPin(
        userId = person,
        point = GeoPoint(48.85, 2.35),
        radiusMeters = 0.0,
        precision = SharedLocationPrecision.EXACT,
        circle = SharedLocationCircle.FRIEND,
        name = "Léo",
        initials = "L",
        deadlineMillis = now + 60 * minute,
        motion = motion,
        motionUntilMillis = until,
    )

    private fun blood(mode: MotionMode, expiresAt: Long = now + 10 * minute, userId: String = person) =
        MotionState(userId = userId, mode = mode, sinceMillis = now - 12 * minute, expiresAtMillis = expiresAt)

    @Test
    fun `without a served position the section is absent, even when a mode is served`() {
        assertThat(LinkWhere.of(pin = null, atMillis = now, blood = blood(MotionMode.WALKING), nowMillis = now)).isNull()
    }

    @Test
    fun `a served position without any served mode shows the map alone, at the served point and time`() {
        val where = LinkWhere.of(pin = pin(), atMillis = now - 3 * minute, blood = null, nowMillis = now)
        assertThat(where).isEqualTo(LinkWhere(GeoPoint(48.85, 2.35), now - 3 * minute, motion = null))
    }

    @Test
    fun `the mode of a Sang wins over the motion the share carries`() {
        val state = blood(MotionMode.AUTOMOTIVE)
        val where = LinkWhere.of(pin(SharedLocationMotion.WALKING, until = now + minute), now, state, now)
        assertThat(where?.motion).isEqualTo(LinkWhereMotion.Blood(state))
    }

    @Test
    fun `an expired Sang mode falls back to the fresh motion of the share`() {
        val where = LinkWhere.of(pin(SharedLocationMotion.CYCLING, until = now + minute), now, blood(MotionMode.WALKING, expiresAt = now), now)
        assertThat(where?.motion).isEqualTo(LinkWhereMotion.Shared(SharedLocationMotion.CYCLING))
    }

    @Test
    fun `the motion of a share older than five minutes is not said`() {
        val where = LinkWhere.of(pin(SharedLocationMotion.RUNNING, until = now), now - 5 * minute, null, now)
        assertThat(where).isNotNull()
        assertThat(where?.motion).isNull()
    }

    @Test
    fun `the mode of someone else never lands on this person`() {
        val where = LinkWhere.of(pin(), now, blood(MotionMode.WALKING, userId = "bbbbbbbbbbbbbbbbbbbbbbbb"), now)
        assertThat(where?.motion).isNull()
    }
}
