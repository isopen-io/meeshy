package me.meeshy.sdk.model.game

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class GamePersonalMissionLawTest {

    private fun input(level: Int = 20, nowMinute: Int = 600, multilingual: Boolean = false, usage: Map<String, Double> = emptyMap(), hours: List<Double>? = null) =
        PersonalMissionInput("u1", "2026-10-05", level, 5, nowMinute, hours, usage, multilingual)

    @Test
    fun `la plage dure trois heures et commence a une heure pleine du matin, du midi ou du soir`() {
        val starts = (1..200).map { n ->
            val draw = GamePersonalMissionLaw.draw(input(nowMinute = 5 * 60).copy(userId = "user-$n"))!!
            assertThat(draw.endMinute - draw.startMinute).isEqualTo(180)
            assertThat(draw.startMinute % 60).isEqualTo(0)
            assertThat(draw.startMinute / 60).isIn(listOf(6, 7, 8, 9, 11, 12, 13, 14, 17, 18, 19, 20))
            assertThat(draw.mission.glory).isEqualTo(0)
            draw.startMinute / 60
        }.toSet()
        assertThat(starts.any { it < 10 }).isTrue()
        assertThat(starts.any { it in 11..14 }).isTrue()
        assertThat(starts.any { it >= 17 }).isTrue()
    }

    @Test
    fun `la part de l'activite dans la plage, 3 sur 15 sans histogramme lisible`() {
        val hours = List(24) { h -> if (h == 18) 50.0 else if (h == 19) 4.0 else if (h == 9) 6.0 else 0.0 }
        assertThat(GamePersonalMissionLaw.windowShare(hours, 17 * 60)).isWithin(1e-12).of(54.0 / 60)
        assertThat(GamePersonalMissionLaw.windowShare(null, 17 * 60)).isWithin(1e-12).of(3.0 / 15)
        assertThat(GamePersonalMissionLaw.windowShare(List(24) { 0.0 }, 6 * 60)).isWithin(1e-12).of(3.0 / 15)
    }

    @Test
    fun `un compte d'un geste par jour ne recoit qu'une mission d'un geste`() {
        val oneADay = MissionProfile(MissionCapability.entries.toSet(), mapOf("content.text_message" to 1.0, "tool.reaction" to 1.0))
        (1..40).forEach { n ->
            val mission = GamePersonalMissionLaw.draw(input(level = 45, multilingual = true).copy(userId = "u-$n", profile = oneADay))!!.mission
            assertThat(mission.target).isEqualTo(1)
        }
    }

    @Test
    fun `le niveau fixe la difficulte et jamais d'Or`() {
        assertThat(GamePersonalMissionLaw.draw(input(level = 5))!!.mission.difficulty).isEqualTo(MissionDifficulty.Easy)
        assertThat(GamePersonalMissionLaw.draw(input(level = 20))!!.mission.difficulty).isEqualTo(MissionDifficulty.Medium)
        assertThat(GamePersonalMissionLaw.draw(input(level = 99))!!.mission.difficulty).isEqualTo(MissionDifficulty.Hard)
    }

    @Test
    fun `tire tard, plus aucune plage ne tient et rien n'est tire`() {
        assertThat(GamePersonalMissionLaw.draw(input(nowMinute = 22 * 60 + 1))).isNull()
        assertThat(GamePersonalMissionLaw.windowStillFits(22 * 60 + 1)).isFalse()
        assertThat(GamePersonalMissionLaw.windowStillFits(22 * 60)).isTrue()
        assertThat(GamePersonalMissionLaw.draw(input(nowMinute = 22 * 60))!!.startMinute).isEqualTo(20 * 60)
        val late = GamePersonalMissionLaw.draw(input(nowMinute = 19 * 60 + 30))!!
        assertThat(late.startMinute).isAtLeast(17 * 60)
    }

    @Test
    fun `une mission de langue n'est jamais proposee a un compte monolingue`() {
        (1..60).forEach { n ->
            val mission = GamePersonalMissionLaw.draw(input(multilingual = false).copy(userId = "user-$n"))!!.mission
            assertThat(mission.prism).isFalse()
        }
    }

    @Test
    fun `la loi est deterministe`() {
        assertThat(GamePersonalMissionLaw.draw(input())).isEqualTo(GamePersonalMissionLaw.draw(input()))
    }

    @Test
    fun `l'etat de la plage`() {
        val s = 1_000L
        val e = 2_000L
        assertThat(GamePersonalMissionLaw.state(s, e, false, 999L)).isEqualTo(PersonalMissionState.Upcoming)
        assertThat(GamePersonalMissionLaw.state(s, e, false, 1_000L)).isEqualTo(PersonalMissionState.Active)
        assertThat(GamePersonalMissionLaw.state(s, e, false, 2_000L)).isEqualTo(PersonalMissionState.Missed)
        assertThat(GamePersonalMissionLaw.state(s, e, true, 5_000L)).isEqualTo(PersonalMissionState.Completed)
        assertThat(GamePersonalMissionLaw.isOpen(s, e, 1_999L)).isTrue()
        assertThat(GamePersonalMissionLaw.isOpen(s, e, 2_000L)).isFalse()
    }

    @Test
    fun `l'histogramme ignore les minutes hors de la journee`() {
        val h = GamePersonalMissionLaw.activeHoursHistogram(listOf(0, 59, 60, 1439, 1440, -1))
        assertThat(h).hasSize(24)
        assertThat(h[0]).isEqualTo(2)
        assertThat(h[1]).isEqualTo(1)
        assertThat(h[23]).isEqualTo(1)
    }

    @Test
    fun `l'activite nommee par la notification`() {
        assertThat(GamePersonalMissionLaw.activity("send-voice")).isEqualTo(PersonalActivity.Voice)
        assertThat(GamePersonalMissionLaw.activity("inconnu")).isEqualTo(PersonalActivity.Chat)
    }
}
