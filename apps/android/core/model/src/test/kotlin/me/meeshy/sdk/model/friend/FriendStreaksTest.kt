package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.ConversationEngagementSnapshot
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLink
import org.junit.Test

/** La flamme d'amitié (A4) et la flamme à tenir aujourd'hui (D2), lues du cache des conversations directes. */
class FriendStreaksTest {

    private val me = "me"
    private val today = "2026-12-06"
    private val yesterday = "2026-12-05"

    private fun direct(id: String, peer: String, snapshot: ConversationEngagementSnapshot?, type: String = "direct") =
        ApiConversation(
            id = id,
            type = type,
            participants = listOf(ApiParticipant(id = "p-$me", userId = me), ApiParticipant(id = "p-$peer", userId = peer)),
            viewerEngagement = snapshot,
        )

    private fun snap(id: String, streak: Int, day: String?, total: Int = 40) =
        ConversationEngagementSnapshot(conversationId = id, totalPoints = total, todayPoints = 0, streakDays = streak, day = day)

    @Test
    fun `chaque ami recoit la serie de SA conversation directe, relue au jour du lecteur`() {
        val streaks = FriendStreaks.byFriend(
            listOf(direct("c1", "ines", snap("c1", 12, today)), direct("c2", "karim", snap("c2", 4, yesterday))),
            readerId = me,
            today = today,
        )
        assertThat(FriendStreaks.shownDays(streaks["ines"])).isEqualTo(12)
        assertThat(FriendStreaks.shownDays(streaks["karim"])).isEqualTo(4)
    }

    @Test
    fun `une serie dont le dernier geste date d'avant-hier est tombee - pas de flamme`() {
        val streaks = FriendStreaks.byFriend(listOf(direct("c1", "ines", snap("c1", 12, "2026-12-04"))), me, today)
        assertThat(FriendStreaks.shownDays(streaks["ines"])).isNull()
    }

    @Test
    fun `un groupe n'est jamais pris pour la conversation d'un ami`() {
        val streaks = FriendStreaks.byFriend(listOf(direct("g1", "ines", snap("g1", 12, today), type = "group")), me, today)
        assertThat(streaks).isEmpty()
    }

    @Test
    fun `deux directs avec la meme personne donnent la plus longue serie`() {
        val streaks = FriendStreaks.byFriend(
            listOf(direct("e2ee", "ines", snap("e2ee", 3, today)), direct("clair", "ines", snap("clair", 9, today))),
            me,
            today,
        )
        assertThat(streaks.getValue("ines").conversationId).isEqualTo("clair")
    }

    @Test
    fun `ce que le socket a pousse au magasin l'emporte quand il est plus recent`() {
        val streaks = FriendStreaks.byFriend(
            listOf(direct("c1", "ines", snap("c1", 4, yesterday))),
            me,
            today,
            held = mapOf("c1" to snap("c1", 5, today, total = 60)),
        )
        assertThat(FriendStreaks.shownDays(streaks["ines"])).isEqualTo(5)
    }

    @Test
    fun `sans instantane ni point, rien a dire`() {
        assertThat(FriendStreaks.byFriend(listOf(direct("c1", "ines", null)), me, today)).isEmpty()
        assertThat(FriendStreaks.byFriend(listOf(direct("c1", "ines", snap("c1", 3, today, total = 0))), me, today)).isEmpty()
    }

    @Test
    fun `un lecteur inconnu n'elit personne`() {
        assertThat(FriendStreaks.byFriend(listOf(direct("c1", "ines", snap("c1", 3, today))), null, today)).isEmpty()
    }

    @Test
    fun `une flamme est a tenir quand la serie court et que personne ne l'a entretenue aujourd'hui`() {
        val held = FriendStreaks.byFriend(
            listOf(direct("c1", "ines", snap("c1", 12, today)), direct("c2", "karim", snap("c2", 4, yesterday))),
            me,
            today,
        )
        assertThat(FriendStreaks.isDueToday(held["ines"], today)).isFalse()
        assertThat(FriendStreaks.isDueToday(held["karim"], today)).isTrue()
        assertThat(FriendStreaks.isDueToday(null, today)).isFalse()
    }

    @Test
    fun `seule la flamme d'un AMI compte pour la pastille`() {
        val held = FriendStreaks.byFriend(listOf(direct("c2", "karim", snap("c2", 4, yesterday))), me, today)
        assertThat(FriendStreaks.anyDueToday(held, friendIds = setOf("karim"), today = today)).isTrue()
        assertThat(FriendStreaks.anyDueToday(held, friendIds = setOf("ines"), today = today)).isFalse()
    }

    @Test
    fun `les signaux de la liste disent le niveau et la flamme de chaque ami, rien pour un inconnu`() {
        val links = listOf(
            RelationLink(
                userId = "ines",
                effectiveLevel = RelationLevel.BLOOD,
                grantedByMe = RelationLevel.BLOOD,
            ),
        )
        val signals = FriendRowSignals(
            levels = FriendRowSignals.levelsOf(links),
            streaks = FriendStreaks.byFriend(listOf(direct("c1", "ines", snap("c1", 12, today))), me, today),
        )
        assertThat(signals.levelOf("ines")).isEqualTo(RelationLevel.BLOOD)
        assertThat(signals.flameDays("ines")).isEqualTo(12)
        assertThat(signals.levelOf("yuki")).isNull()
        assertThat(signals.flameDays("yuki")).isNull()
        assertThat(FriendRowSignals.None.flameDays("ines")).isNull()
    }
}
