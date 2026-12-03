package me.meeshy.sdk.model.motion

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Les modes servis, par personne (#18742) : remplacés, effacés, réconciliés, rangés par compte, jamais expirés. */
class MotionRosterTest {
    private fun state(userId: String = "awa", mode: MotionMode = MotionMode.WALKING, expires: Long = 1_000L) =
        MotionState(userId, mode, 10L, expires)

    @Test
    fun `updated remplace, cleared efface, un etat expire ne se lit plus`() {
        val roster = MotionRoster().apply(MotionEvent.Updated(state())).apply(MotionEvent.Updated(state(mode = MotionMode.AUTOMOTIVE)))
        assertThat(roster.stateOf("awa", 0L)?.mode).isEqualTo(MotionMode.AUTOMOTIVE)
        assertThat(roster.stateOf("awa", 1_000L)).isNull()
        assertThat(roster.apply(MotionEvent.Cleared("awa")).stateOf("awa", 0L)).isNull()
    }

    @Test
    fun `un rattrapage parti avant un evenement ne ressuscite pas ce qu'il a efface`() {
        val before = MotionRoster().apply(MotionEvent.Updated(state()))
        val mark = before.mark
        val after = before.apply(MotionEvent.Cleared("awa"))
        val reconciled = after.reconcile(listOf(state(), state(userId = "jo")), mark)
        assertThat(reconciled.byUser.keys).containsExactly("jo")
    }

    @Test
    fun `le cliche se relit pour le meme compte seulement, sans etat expire ni le mien`() {
        val roster = MotionRoster(byUser = mapOf("awa" to state(), "jo" to state(userId = "jo", expires = 50L), "me" to state(userId = "me")))
        val snapshot = MotionRosterSnapshot.of("me", roster)
        assertThat(snapshot.restore("me", 100L).byUser.keys).containsExactly("awa")
        assertThat(snapshot.restore("someone-else", 100L).byUser).isEmpty()
        assertThat(snapshot.restore(null, 100L).byUser).isEmpty()
    }
}
