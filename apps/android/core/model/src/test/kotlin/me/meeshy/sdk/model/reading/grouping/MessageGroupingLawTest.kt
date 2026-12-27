package me.meeshy.sdk.model.reading.grouping

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import org.junit.Test

/**
 * Ce que les vecteurs communs ne disent pas : la part ANDROID de la loi (#25144) — une date qui peut
 * manquer, l'identité du lecteur, le calendrier d'un vrai fuseau. La borne, l'écart négatif et le
 * jour décalé sont déjà gardés par `MessageGroupingVectorsTest`.
 */
class MessageGroupingLawTest {

    private val minute = 60_000L
    private val noon = Instant.parse("2026-12-26T12:00:00Z").toEpochMilli()

    private fun turn(sender: String = "a", at: Long? = noon, isSystem: Boolean = false) =
        GroupingTurn(senderId = sender, isSystem = isSystem, atMillis = at)

    private fun continuesWithinDay(earlier: GroupingTurn, later: GroupingTurn) =
        MessageGroupingLaw.continuesWithinDay(earlier, later)

    @Test
    fun `une date manquante saute le test de la fenetre`() {
        assertThat(continuesWithinDay(turn(at = noon), turn(at = null))).isTrue()
        assertThat(continuesWithinDay(turn(at = null), turn(at = noon))).isTrue()
        assertThat(continuesWithinDay(turn(at = null), turn(at = null))).isTrue()
    }

    @Test
    fun `une date manquante saute aussi le test du jour`() {
        val paris = ZoneId.of("Europe/Paris")
        assertThat(MessageGroupingLaw.continuesGroup(turn(at = noon), turn(at = null), paris)).isTrue()
        assertThat(MessageGroupingLaw.continuesGroup(turn(at = null), turn(at = noon), paris)).isTrue()
    }

    @Test
    fun `une date manquante ne sauve ni un avis systeme ni un auteur different`() {
        assertThat(continuesWithinDay(turn(at = null), turn(at = null, isSystem = true))).isFalse()
        assertThat(continuesWithinDay(turn(sender = "a", at = null), turn(sender = "b", at = null))).isFalse()
        assertThat(continuesWithinDay(turn(sender = "", at = null), turn(sender = "", at = null))).isFalse()
    }

    @Test
    fun `la borne est exclue, un ecart negatif ne rompt pas`() {
        assertThat(continuesWithinDay(turn(at = noon), turn(at = noon + 3 * minute - 1))).isTrue()
        assertThat(continuesWithinDay(turn(at = noon), turn(at = noon + 3 * minute))).isFalse()
        assertThat(continuesWithinDay(turn(at = noon), turn(at = noon - 5_000))).isTrue()
    }

    @Test
    fun `le lecteur a une seule identite quel que soit l'identifiant que le serveur a pose`() {
        val mine = listOf(
            GroupingTurn.of(senderId = "u-real", isOutgoing = true, isSystem = false, atMillis = noon),
            GroupingTurn.of(senderId = "temp-17", isOutgoing = true, isSystem = false, atMillis = noon + 1_000),
            GroupingTurn.of(senderId = null, isOutgoing = true, isSystem = false, atMillis = noon + 2_000),
        )
        assertThat(MessageGroupingLaw.groupBoundaries(mine, ZoneOffset.UTC).heads).containsExactly(true, false, false).inOrder()
        assertThat(MessageGroupingLaw.groupBoundaries(mine, ZoneOffset.UTC).tails).containsExactly(false, false, true).inOrder()
    }

    @Test
    fun `un message envoye et un message recu ne se regroupent jamais, meme sous un identifiant egal`() {
        val sent = GroupingTurn.of(senderId = "me", isOutgoing = true, isSystem = false, atMillis = noon)
        val received = GroupingTurn.of(senderId = "me", isOutgoing = false, isSystem = false, atMillis = noon + 1_000)
        assertThat(continuesWithinDay(sent, received)).isFalse()
        assertThat(continuesWithinDay(received, sent)).isFalse()
    }

    @Test
    fun `un message recu sans expediteur identifie n'est jamais de la meme personne qu'un autre`() {
        val anonymous = GroupingTurn.of(senderId = null, isOutgoing = false, isSystem = false, atMillis = noon)
        val blank = GroupingTurn.of(senderId = "", isOutgoing = false, isSystem = false, atMillis = noon + 1_000)
        assertThat(continuesWithinDay(anonymous, anonymous)).isFalse()
        assertThat(continuesWithinDay(anonymous, blank)).isFalse()
        assertThat(continuesWithinDay(blank, blank)).isFalse()
    }

    @Test
    fun `un avis systeme du lecteur reste un avis, jamais une prise de parole`() {
        val notice = GroupingTurn.of(senderId = "me", isOutgoing = true, isSystem = true, atMillis = noon)
        val spoken = GroupingTurn.of(senderId = "me", isOutgoing = true, isSystem = false, atMillis = noon + 1_000)
        assertThat(continuesWithinDay(notice, spoken)).isFalse()
        assertThat(continuesWithinDay(spoken, notice)).isFalse()
    }

    @Test
    fun `le jour est celui du fuseau du lecteur, pas celui d'UTC`() {
        val beforeParisMidnight = Instant.parse("2026-12-26T22:59:30Z").toEpochMilli()
        val afterParisMidnight = Instant.parse("2026-12-26T23:00:30Z").toEpochMilli()
        val earlier = turn(at = beforeParisMidnight)
        val later = turn(at = afterParisMidnight)
        assertThat(MessageGroupingLaw.continuesGroup(earlier, later, ZoneOffset.UTC)).isTrue()
        assertThat(MessageGroupingLaw.continuesGroup(earlier, later, ZoneId.of("Europe/Paris"))).isFalse()
    }

    @Test
    fun `un changement d'heure en pleine suite ne la rompt pas, la fenetre se mesure en temps absolu`() {
        val paris = ZoneId.of("Europe/Paris")
        val beforeJump = Instant.parse("2027-03-28T00:59:30Z").toEpochMilli()
        val afterJump = Instant.parse("2027-03-28T01:00:30Z").toEpochMilli()
        assertThat(MessageGroupingLaw.continuesGroup(turn(at = beforeJump), turn(at = afterJump), paris)).isTrue()
    }

    @Test
    fun `le numero du jour suit le decalage du lecteur`() {
        val hour = 3_600_000L
        assertThat(MessageGroupingLaw.dayIndexAt(0L, 0.0)).isEqualTo(0L)
        assertThat(MessageGroupingLaw.dayIndexAt(-1L, 0.0)).isEqualTo(-1L)
        assertThat(MessageGroupingLaw.dayIndexAt(23 * hour, 0.0)).isEqualTo(0L)
        assertThat(MessageGroupingLaw.dayIndexAt(23 * hour, 120.0)).isEqualTo(1L)
        assertThat(MessageGroupingLaw.dayIndexAt(1 * hour, -300.0)).isEqualTo(-1L)
    }

    @Test
    fun `un fil vide n'a ni tete ni queue`() {
        val boundaries = MessageGroupingLaw.groupBoundaries(emptyList(), ZoneOffset.UTC)
        assertThat(boundaries.heads).isEmpty()
        assertThat(boundaries.tails).isEmpty()
    }
}
