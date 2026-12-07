package me.meeshy.sdk.model.battery

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Le niveau répondu à « Tu as la charge ? » vit hors du fil des épisodes : il survit au rattrapage, cède au plus frais. */
class BatteryRosterAnsweredTest {
    private val lifetime = BatteryRoster.ANSWERED_LIFETIME_MILLIS

    private fun state(userId: String = "a", level: Int = 64, measuredAt: Long = 1_000L) =
        BatteryState(userId, BatteryPhase.LOW, level, charging = false, lowPower = false, estimatedMinutes = null, measuredAtMillis = measuredAt, deviceLabel = null)

    @Test
    fun `un niveau repondu se lit sur l'avatar de sa personne`() {
        val roster = BatteryRoster().answer(state(level = 64))
        assertThat(roster.stateOf("a")?.level).isEqualTo(64)
        assertThat(roster.stateOf("b")).isNull()
    }

    @Test
    fun `un rattrapage qui ne sert rien pour la personne ne l'efface pas`() {
        val answered = BatteryRoster().answer(state(level = 64))
        val roster = answered.reconcile(listOf(state(userId = "b", level = 12)), since = answered.mark)
        assertThat(roster.stateOf("a")?.level).isEqualTo(64)
        assertThat(roster.stateOf("b")?.level).isEqualTo(12)
    }

    @Test
    fun `un rattrapage vide ne l'efface pas non plus`() {
        val answered = BatteryRoster().answer(state(level = 64))
        assertThat(answered.reconcile(emptyList(), since = answered.mark).stateOf("a")?.level).isEqualTo(64)
    }

    @Test
    fun `battery cleared l'efface aussi, la passerelle l'emettant quand le lien ne sert plus`() {
        val roster = BatteryRoster().answer(state(level = 64)).apply(BatteryEvent.Cleared("a", null))
        assertThat(roster.stateOf("a")).isNull()
    }

    @Test
    fun `un etat plus frais de la meme personne le remplace`() {
        val roster = BatteryRoster().answer(state(level = 64, measuredAt = 1_000L)).receive(state(level = 40, measuredAt = 2_000L))
        assertThat(roster.stateOf("a")?.level).isEqualTo(40)
        assertThat(roster.answered).isEmpty()
    }

    @Test
    fun `un rattrapage plus frais pour la personne le remplace`() {
        val answered = BatteryRoster().answer(state(level = 64, measuredAt = 1_000L))
        val roster = answered.reconcile(listOf(state(level = 30, measuredAt = 5_000L)), since = answered.mark)
        assertThat(roster.stateOf("a")?.level).isEqualTo(30)
        assertThat(roster.answered).isEmpty()
    }

    @Test
    fun `un etat d'episode plus ancien que la reponse ne la cache pas`() {
        val roster = BatteryRoster().answer(state(level = 64, measuredAt = 5_000L)).receive(state(level = 12, measuredAt = 1_000L))
        assertThat(roster.stateOf("a")?.level).isEqualTo(64)
    }

    @Test
    fun `une reponse plus ancienne que l'etat tenu est ignoree`() {
        val roster = BatteryRoster().receive(state(level = 12, measuredAt = 5_000L)).answer(state(level = 64, measuredAt = 1_000L))
        assertThat(roster.stateOf("a")?.level).isEqualTo(12)
        assertThat(roster.answered).isEmpty()
    }

    @Test
    fun `trente minutes apres sa mesure, le niveau repondu s'efface`() {
        val roster = BatteryRoster().answer(state(level = 64, measuredAt = 1_000L))
        assertThat(roster.expire(1_000L + lifetime - 1).stateOf("a")?.level).isEqualTo(64)
        assertThat(roster.expire(1_000L + lifetime).stateOf("a")).isNull()
    }

    @Test
    fun `l'expiration rend l'etat d'episode quand il y en a un`() {
        val roster = BatteryRoster().receive(state(level = 12, measuredAt = 500L)).answer(state(level = 64, measuredAt = 1_000L))
        assertThat(roster.expire(1_000L + lifetime).stateOf("a")?.level).isEqualTo(12)
    }

    @Test
    fun `la prochaine expiration est celle du plus ancien niveau repondu`() {
        val roster = BatteryRoster()
            .answer(state(userId = "a", measuredAt = 3_000L))
            .answer(state(userId = "b", measuredAt = 1_000L))
        assertThat(roster.nextAnswerExpiryMillis()).isEqualTo(1_000L + lifetime)
        assertThat(BatteryRoster().nextAnswerExpiryMillis()).isNull()
    }
}
