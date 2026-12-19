package me.meeshy.sdk.model.unwell

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La réduction PURE des malaises qu'on me sert (#18749) : ordre du fil, rattrapage, expiration, cache par compte. */
class UnwellRosterTest {
    private val awa = "awa"
    private val ben = "ben"

    private fun state(userId: String = awa, since: Long = 1_000L, expires: Long = 10_000L) = UnwellState(userId, since, expires)

    @Test
    fun `declared pose l'etat, cleared l'efface`() {
        val held = UnwellRoster().apply(UnwellEvent.Declared(state(), announcedAtMillis = null))
        assertThat(held.stateOf(awa, 2_000L)).isEqualTo(state())
        assertThat(held.apply(UnwellEvent.Cleared(awa, UnwellClearedReason.BETTER)).stateOf(awa, 2_000L)).isNull()
    }

    @Test
    fun `un etat plus ancien que celui tenu est un rejeu, ignore`() {
        val held = UnwellRoster().receive(state(since = 5_000L))
        assertThat(held.receive(state(since = 1_000L)).stateOf(awa, 6_000L)?.sinceMillis).isEqualTo(5_000L)
    }

    @Test
    fun `un etat expire ne se lit plus, meme sans cleared, et s'elague`() {
        val held = UnwellRoster().receive(state(expires = 3_000L)).receive(state(ben, expires = 9_000L))
        assertThat(held.stateOf(awa, 3_000L)).isNull()
        assertThat(held.pruned(3_000L).byUser.keys).containsExactly(ben)
        assertThat(held.nextExpiryMillis()).isEqualTo(3_000L)
    }

    @Test
    fun `le rattrapage fait foi, sauf pour qui un evenement a touche depuis son depart`() {
        val before = UnwellRoster().receive(state(ben))
        val mark = before.mark
        val after = before.apply(UnwellEvent.Cleared(awa, reason = null))
        val reconciled = after.reconcile(listOf(state(awa), state(ben, since = 2_000L)), since = mark)
        assertThat(reconciled.stateOf(awa, 2_000L)).isNull()
        assertThat(reconciled.stateOf(ben, 3_000L)?.sinceMillis).isEqualTo(2_000L)
    }

    @Test
    fun `le cache se relit pour le meme compte seulement, sans etat expire`() {
        val roster = UnwellRoster().receive(state(expires = 3_000L)).receive(state(ben, expires = 9_000L))
        val snapshot = UnwellRosterSnapshot.of("moi", roster, nowMillis = 2_000L)
        assertThat(snapshot.restore("moi", nowMillis = 4_000L).byUser.keys).containsExactly(ben)
        assertThat(snapshot.restore("autre", nowMillis = 2_000L).byUser).isEmpty()
        assertThat(snapshot.restore(null, nowMillis = 2_000L).byUser).isEmpty()
        assertThat(UnwellRosterSnapshot.of("moi", roster, nowMillis = 5_000L).items.map { it.userId }).containsExactly(ben)
    }

    @Test
    fun `mon propre etat se range par compte et tombe a son expiration`() {
        val own = OwnUnwellSnapshot("moi", OwnUnwell(1_000L, 5_000L))
        assertThat(own.restore("moi", 4_000L)).isEqualTo(OwnUnwell(1_000L, 5_000L))
        assertThat(own.restore("moi", 5_000L)).isNull()
        assertThat(own.restore("autre", 2_000L)).isNull()
    }
}
