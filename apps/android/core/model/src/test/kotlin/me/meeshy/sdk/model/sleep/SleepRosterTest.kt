package me.meeshy.sdk.model.sleep

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La réduction PURE du magasin du sommeil (#18740) : remplacer, effacer, rattraper sans ressusciter, peindre à froid. */
class SleepRosterTest {
    private fun state(userId: String = "awa", value: SleepStateValue = SleepStateValue.ASLEEP, since: Long = 10L, expires: Long = 1_000L) =
        SleepState(userId, value, since, SleepSource.INFERRED, expires)

    @Test
    fun `updated remplace l'etat tenu et cleared l'efface`() {
        val roster = SleepRoster()
            .apply(SleepEvent.Updated(state(), null))
            .apply(SleepEvent.Updated(state(value = SleepStateValue.AWAKE, since = 20L), null))
        assertThat(roster.stateOf("awa", 0L)?.state).isEqualTo(SleepStateValue.AWAKE)
        assertThat(roster.apply(SleepEvent.Cleared("awa")).stateOf("awa", 0L)).isNull()
    }

    @Test
    fun `un etat expire ne se lit plus, meme sans cleared`() {
        val roster = SleepRoster().apply(SleepEvent.Updated(state(expires = 50L), null))
        assertThat(roster.stateOf("awa", 49L)).isNotNull()
        assertThat(roster.stateOf("awa", 50L)).isNull()
    }

    @Test
    fun `un rattrapage parti avant un cleared ne ressuscite rien`() {
        val before = SleepRoster().apply(SleepEvent.Updated(state(), null))
        val mark = before.mark
        val cleared = before.apply(SleepEvent.Cleared("awa"))
        val reconciled = cleared.reconcile(listOf(state(), state(userId = "jo")), mark)
        assertThat(reconciled.stateOf("awa", 0L)).isNull()
        assertThat(reconciled.stateOf("jo", 0L)).isNotNull()
    }

    @Test
    fun `le rattrapage fait foi pour qui n'a pas bouge`() {
        val roster = SleepRoster().apply(SleepEvent.Updated(state(userId = "old"), null))
        val reconciled = roster.reconcile(listOf(state(userId = "awa")), roster.mark)
        assertThat(reconciled.byUser.keys).containsExactly("awa")
    }

    @Test
    fun `le cache se relit pour le meme compte seulement, sans les etats expires`() {
        val roster = SleepRoster().apply(SleepEvent.Updated(state(expires = 500L), null)).apply(SleepEvent.Updated(state(userId = "jo", expires = 50L), null))
        val snapshot = SleepRosterSnapshot.of("me", roster)
        assertThat(snapshot.restore("me", nowMillis = 100L).byUser.keys).containsExactly("awa")
        assertThat(snapshot.restore("someone-else", nowMillis = 100L).byUser).isEmpty()
        assertThat(snapshot.restore(null, nowMillis = 100L).byUser).isEmpty()
        assertThat(snapshot.restore("me", nowMillis = 100L).stateOf("awa", 100L)).isEqualTo(state(expires = 500L))
    }
}
