package me.meeshy.sdk.model.blooddistance

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Les distances servies, par personne (#18752) : remplacées, effacées, réconciliées, rangées par compte, jamais expirées. */
class BloodDistanceRosterTest {
    private fun state(userId: String = "awa", meters: Int = 3200, expires: Long = 1_000L) =
        BloodDistanceState(userId, BloodDistance(meters, BloodDistanceBucket.KM), 10L, expires)

    @Test
    fun `updated remplace, cleared efface, un etat expire ne se lit plus`() {
        val roster = BloodDistanceRoster().apply(BloodDistanceEvent.Updated(state())).apply(BloodDistanceEvent.Updated(state(meters = 5000)))
        assertThat(roster.stateOf("awa", 0L)?.distance?.meters).isEqualTo(5000)
        assertThat(roster.stateOf("awa", 1_000L)).isNull()
        assertThat(roster.apply(BloodDistanceEvent.Cleared("awa")).stateOf("awa", 0L)).isNull()
    }

    @Test
    fun `un rattrapage parti avant un evenement ne ressuscite pas ce qu'il a efface`() {
        val before = BloodDistanceRoster().apply(BloodDistanceEvent.Updated(state()))
        val mark = before.mark
        val after = before.apply(BloodDistanceEvent.Cleared("awa"))
        val reconciled = after.reconcile(listOf(state(), state(userId = "jo")), mark)
        assertThat(reconciled.byUser.keys).containsExactly("jo")
    }

    @Test
    fun `le rattrapage remplace ce qui n'a pas bouge depuis son depart`() {
        val roster = BloodDistanceRoster().apply(BloodDistanceEvent.Updated(state(userId = "old")))
        val reconciled = roster.reconcile(listOf(state(userId = "jo")), roster.mark)
        assertThat(reconciled.byUser.keys).containsExactly("jo")
    }

    @Test
    fun `le cliche se relit pour le meme compte seulement, sans etat expire ni le mien`() {
        val roster = BloodDistanceRoster(byUser = mapOf("awa" to state(), "jo" to state(userId = "jo", expires = 50L), "me" to state(userId = "me")))
        val snapshot = BloodDistanceRosterSnapshot.of("me", roster)
        assertThat(snapshot.restore("me", 100L).byUser.keys).containsExactly("awa")
        assertThat(snapshot.restore("me", 100L).stateOf("awa", 100L)).isEqualTo(state())
        assertThat(snapshot.restore("someone-else", 100L).byUser).isEmpty()
        assertThat(snapshot.restore(null, 100L).byUser).isEmpty()
    }
}
