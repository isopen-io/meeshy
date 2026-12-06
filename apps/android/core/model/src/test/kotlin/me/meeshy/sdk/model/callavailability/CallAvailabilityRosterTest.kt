package me.meeshy.sdk.model.callavailability

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La réduction PURE des statuts « dispo pour un appel » qu'on me sert (#18743) : ordre du fil, rattrapage, fin, cache par compte. */
class CallAvailabilityRosterTest {
    private val awa = "awa"
    private val ben = "ben"

    private fun state(userId: String = awa, since: Long = 1_000L, until: Long = 10_000L) = CallAvailabilityState(userId, since, until)

    @Test
    fun `updated pose le statut, cleared l'efface`() {
        val held = CallAvailabilityRoster().apply(CallAvailabilityEvent.Updated(state(), announcedAtMillis = null))
        assertThat(held.stateOf(awa, 2_000L)).isEqualTo(state())
        assertThat(held.apply(CallAvailabilityEvent.Cleared(awa, CallAvailabilityClearedReason.ENDED)).stateOf(awa, 2_000L)).isNull()
    }

    @Test
    fun `une nouvelle fin du meme statut remplace l'ancienne, un statut plus ancien est un rejeu`() {
        val held = CallAvailabilityRoster().receive(state(since = 5_000L, until = 8_000L))
        assertThat(held.receive(state(since = 5_000L, until = 20_000L)).stateOf(awa, 9_000L)?.untilMillis).isEqualTo(20_000L)
        assertThat(held.receive(state(since = 1_000L, until = 30_000L)).stateOf(awa, 6_000L)?.untilMillis).isEqualTo(8_000L)
    }

    @Test
    fun `un statut ne se lit plus a sa fin, meme sans cleared, et s'elague`() {
        val held = CallAvailabilityRoster().receive(state(until = 3_000L)).receive(state(ben, until = 9_000L))
        assertThat(held.stateOf(awa, 3_000L)).isNull()
        assertThat(held.stateOf(awa, 2_999L)).isNotNull()
        assertThat(held.pruned(3_000L).byUser.keys).containsExactly(ben)
        assertThat(held.pruned(1_000L)).isSameInstanceAs(held)
        assertThat(held.nextExpiryMillis()).isEqualTo(3_000L)
        assertThat(CallAvailabilityRoster().nextExpiryMillis()).isNull()
    }

    @Test
    fun `le rattrapage fait foi, sauf pour qui un evenement a touche depuis son depart`() {
        val before = CallAvailabilityRoster().receive(state(ben))
        val mark = before.mark
        val after = before.apply(CallAvailabilityEvent.Cleared(awa, reason = null))
        val reconciled = after.reconcile(listOf(state(awa), state(ben, since = 2_000L)), since = mark)
        assertThat(reconciled.stateOf(awa, 2_000L)).isNull()
        assertThat(reconciled.stateOf(ben, 3_000L)?.sinceMillis).isEqualTo(2_000L)
        assertThat(CallAvailabilityRoster().receive(state()).reconcile(emptyList(), since = Long.MAX_VALUE).byUser).isEmpty()
    }

    @Test
    fun `le cache se relit pour le meme compte seulement, sans statut fini`() {
        val roster = CallAvailabilityRoster().receive(state(until = 3_000L)).receive(state(ben, until = 9_000L))
        val snapshot = CallAvailabilityRosterSnapshot.of("moi", roster, nowMillis = 2_000L)
        assertThat(snapshot.restore("moi", nowMillis = 4_000L).byUser.keys).containsExactly(ben)
        assertThat(snapshot.restore("autre", nowMillis = 2_000L).byUser).isEmpty()
        assertThat(snapshot.restore(null, nowMillis = 2_000L).byUser).isEmpty()
        assertThat(CallAvailabilityRosterSnapshot.of("moi", roster, nowMillis = 5_000L).items.map { it.userId }).containsExactly(ben)
    }

    @Test
    fun `mon propre statut se range par compte et tombe a sa fin`() {
        val own = OwnCallAvailabilitySnapshot("moi", OwnCallAvailability(1_000L, 5_000L))
        assertThat(own.restore("moi", 4_000L)).isEqualTo(OwnCallAvailability(1_000L, 5_000L))
        assertThat(own.restore("moi", 5_000L)).isNull()
        assertThat(own.restore("autre", 2_000L)).isNull()
        assertThat(own.restore(null, 2_000L)).isNull()
    }
}
