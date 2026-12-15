package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PresenceLastSeen
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

/** La ligne d'un ami de la vue Amis v2 (A6, A7, A9) : ce qui s'affiche n'est que ce qui est servi. */
class FriendRowLawTest {

    private val now = 1_765_000_000_000L
    private fun iso(millis: Long) = java.time.Instant.ofEpochMilli(millis).toString()

    @Test
    fun `aucun texte En ligne, et le cercle ne s'ecrit pas - l'avatar le porte (#24050)`() {
        val detail = FriendRowLaw.detail(RelationLevel.CLOSE, false, PresenceState.ONLINE, iso(now - 5_000), now)
        assertThat(detail).isEmpty()
    }

    @Test
    fun `vu il y a seulement quand l'ami n'est pas en ligne et que l'instant est servi`() {
        assertThat(FriendRowLaw.lastSeen(PresenceState.AWAY, iso(now - 12 * 60_000L), now)).isEqualTo(PresenceLastSeen.MinutesAgo(12))
        assertThat(FriendRowLaw.lastSeen(null, iso(now - 3 * 3_600_000L), now)).isEqualTo(PresenceLastSeen.HoursAgo(3))
        assertThat(FriendRowLaw.lastSeen(PresenceState.OFFLINE, null, now)).isNull()
        assertThat(FriendRowLaw.lastSeen(PresenceState.ONLINE, iso(now - 12 * 60_000L), now)).isNull()
        assertThat(FriendRowLaw.lastSeen(PresenceState.IDLE, iso(now - 10_000L), now)).isNull()
    }

    @Test
    fun `la distance s'ecrit pour un Sang qui la partage, jamais pour un lien connu plus bas`() {
        assertThat(FriendRowLaw.showsDistance(true, RelationLevel.BLOOD)).isTrue()
        assertThat(FriendRowLaw.showsDistance(true, null)).isTrue()
        assertThat(FriendRowLaw.showsDistance(true, RelationLevel.CLOSE)).isFalse()
        assertThat(FriendRowLaw.showsDistance(false, RelationLevel.BLOOD)).isFalse()
    }

    @Test
    fun `la ligne de detail se lit distance, vu il y a - jamais le cercle (#24050)`() {
        val detail = FriendRowLaw.detail(RelationLevel.BLOOD, true, PresenceState.OFFLINE, iso(now - 2 * 86_400_000L), now)
        assertThat(detail).containsExactly(
            FriendRowDetailPart.Distance,
            FriendRowDetailPart.LastSeen(PresenceLastSeen.DaysAgo(2)),
        ).inOrder()
    }

    @Test
    fun `rien de servi - aucune ligne de detail`() {
        assertThat(FriendRowLaw.detail(null, false, null, null, now)).isEmpty()
    }

    @Test
    fun `la phrase TalkBack suit l'ordre nom, cercle, presence, flamme, distance, batterie, ecoute`() {
        val spoken = FriendRowLaw.speech(
            name = "Inès Benali",
            circle = "cercle Sang",
            presence = "en ligne",
            flame = "Flamme de 12 jours",
            distance = "à 3,2 km",
            battery = "Batterie de Inès Benali : 18 %",
            listening = "En ce moment : Flowers · Spotify",
        )
        assertThat(spoken).isEqualTo(
            "Inès Benali, cercle Sang, en ligne, Flamme de 12 jours, à 3,2 km, Batterie de Inès Benali : 18 %, " +
                "En ce moment : Flowers · Spotify",
        )
    }

    @Test
    fun `la phrase ne dit que ce qui est affiche`() {
        assertThat(FriendRowLaw.speech(name = "Yuki Chen", circle = "cercle Connaissance", lastSeen = "Vu il y a 1 j", flame = " "))
            .isEqualTo("Yuki Chen, cercle Connaissance, Vu il y a 1 j")
    }
}
