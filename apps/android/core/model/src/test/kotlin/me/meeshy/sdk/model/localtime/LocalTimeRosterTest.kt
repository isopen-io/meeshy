package me.meeshy.sdk.model.localtime

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Le dictionnaire `userId → fuseau` (#18739) : remplacé par `updated`, retiré par `cleared`, rattrapé sans ressusciter. */
class LocalTimeRosterTest {

    @Test
    fun `updated remplace l'entree, cleared la retire`() {
        val roster = LocalTimeRoster()
            .apply(LocalTimeEvent.Updated(LocalTimeState("awa", "Europe/Paris"), null))
            .apply(LocalTimeEvent.Updated(LocalTimeState("awa", "Asia/Tokyo"), null))
        assertThat(roster.timeZoneOf("awa")).isEqualTo("Asia/Tokyo")
        assertThat(roster.apply(LocalTimeEvent.Cleared("awa")).timeZoneOf("awa")).isNull()
        assertThat(roster.timeZoneOf(null)).isNull()
    }

    @Test
    fun `le rattrapage fait foi, sauf pour qui a bouge depuis son depart`() {
        val start = LocalTimeRoster().apply(LocalTimeEvent.Updated(LocalTimeState("old", "Europe/Paris"), null))
        val mark = start.mark
        val moved = start
            .apply(LocalTimeEvent.Cleared("awa"))
            .apply(LocalTimeEvent.Updated(LocalTimeState("ben", "America/New_York"), null))
        val served = listOf(LocalTimeState("awa", "Asia/Tokyo"), LocalTimeState("ben", "Europe/Paris"), LocalTimeState("cy", "Africa/Lagos"))
        val reconciled = moved.reconcile(served, mark)
        assertThat(reconciled.byUser).containsExactly("ben", "America/New_York", "cy", "Africa/Lagos")
    }

    @Test
    fun `le cache se relit pour le meme compte seulement`() {
        val roster = LocalTimeRoster().apply(LocalTimeEvent.Updated(LocalTimeState("awa", "Asia/Tokyo"), null))
        val snapshot = LocalTimeRosterSnapshot.of("me", roster)
        assertThat(snapshot.restore("me").byUser).containsExactly("awa", "Asia/Tokyo")
        assertThat(snapshot.restore("other").byUser).isEmpty()
        assertThat(snapshot.restore(null).byUser).isEmpty()
    }
}
