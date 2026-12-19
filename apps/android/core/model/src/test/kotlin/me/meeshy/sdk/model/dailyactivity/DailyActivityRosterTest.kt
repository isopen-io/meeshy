package me.meeshy.sdk.model.dailyactivity

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Le magasin des pas du jour qu'on me sert, par personne (#18750) : remplacer, effacer, rattraper, cesser à la fin du jour. */
class DailyActivityRosterTest {
    private val hour = 3_600_000L
    private val grace = DailyActivityContract.GRACE_AFTER_MIDNIGHT_MINUTES * 60_000L

    private fun state(user: String = "awa", day: String = "2026-12-04", steps: Int = 6400, updatedAt: Long = 10 * hour, expiresAt: Long = 40 * hour) =
        DailyActivityState(user, day, steps, null, updatedAt, expiresAt)

    @Test
    fun `un etat ne se montre que tant que le jour de l'emetteur dure, avant meme l'expiration servie`() {
        val held = state(expiresAt = 40 * hour)
        assertThat(held.visibleUntilMillis).isEqualTo(40 * hour - grace)
        assertThat(held.isLive(40 * hour - grace - 1)).isTrue()
        assertThat(held.isLive(40 * hour - grace)).isFalse()
    }

    @Test
    fun `activity updated remplace l'etat tenu, un rejeu plus ancien est ignore`() {
        val first = DailyActivityRoster().apply(DailyActivityEvent.Updated(state(steps = 6400, updatedAt = 10 * hour)))
        val newer = first.apply(DailyActivityEvent.Updated(state(steps = 7000, updatedAt = 11 * hour)))
        assertThat(newer.stateOf("awa", 12 * hour)?.steps).isEqualTo(7000)
        val replayed = newer.apply(DailyActivityEvent.Updated(state(steps = 6400, updatedAt = 10 * hour)))
        assertThat(replayed.stateOf("awa", 12 * hour)?.steps).isEqualTo(7000)
        val yesterday = newer.apply(DailyActivityEvent.Updated(state(day = "2026-12-03", steps = 9000, updatedAt = 12 * hour)))
        assertThat(yesterday.stateOf("awa", 12 * hour)?.steps).isEqualTo(7000)
        val tomorrow = newer.apply(DailyActivityEvent.Updated(state(day = "2026-12-05", steps = 100, updatedAt = 9 * hour)))
        assertThat(tomorrow.stateOf("awa", 12 * hour)?.steps).isEqualTo(100)
    }

    @Test
    fun `activity cleared efface, et un etat expire ne se lit plus`() {
        val roster = DailyActivityRoster().receive(state()).apply(DailyActivityEvent.Cleared("awa"))
        assertThat(roster.stateOf("awa", 12 * hour)).isNull()
        val live = DailyActivityRoster().receive(state(expiresAt = 20 * hour))
        assertThat(live.stateOf("awa", 20 * hour - grace)).isNull()
        assertThat(live.pruned(20 * hour - grace).byUser).isEmpty()
        assertThat(live.nextExpiryMillis()).isEqualTo(20 * hour - grace)
    }

    @Test
    fun `le rattrapage fait foi sauf pour qui un evenement a touche depuis`() {
        val before = DailyActivityRoster().receive(state(user = "awa")).receive(state(user = "ben"))
        val mark = before.mark
        val moved = before.apply(DailyActivityEvent.Cleared("ben"))
        val reconciled = moved.reconcile(listOf(state(user = "ben", steps = 1), state(user = "cle")), mark)
        assertThat(reconciled.byUser.keys).containsExactly("cle")
    }

    @Test
    fun `le cache se range par compte et ne repeint rien d'expire ni d'un autre compte`() {
        val roster = DailyActivityRoster().receive(state(user = "awa", expiresAt = 40 * hour)).receive(state(user = "ben", expiresAt = 5 * hour))
        val snapshot = DailyActivityRosterSnapshot.of("moi", roster, 4 * hour)
        assertThat(snapshot.restore("moi", 12 * hour).byUser.keys).containsExactly("awa")
        assertThat(snapshot.restore("autre", 12 * hour).byUser).isEmpty()
        assertThat(snapshot.restore(null, 12 * hour).byUser).isEmpty()
        assertThat(snapshot.restore("moi", 12 * hour).byUser.getValue("awa")).isEqualTo(state(user = "awa", expiresAt = 40 * hour))
    }
}
