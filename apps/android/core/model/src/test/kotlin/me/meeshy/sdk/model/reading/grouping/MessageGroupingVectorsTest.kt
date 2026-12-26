package me.meeshy.sdk.model.reading.grouping

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.time.ZoneOffset
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import me.meeshy.sdk.testutil.SharedFixtures
import org.junit.Test

/**
 * Rejeu des vecteurs COMMUNS de la loi de regroupement (`message-grouping.vectors.json`, #25144) :
 * dix-sept cas écrits à la main — un oracle indépendant de la loi TypeScript, jamais généré en
 * l'exécutant — que le web, iOS et la Rivière rejouent contre leur propre code. Android les rejoue
 * deux fois : par le calendrier du lecteur (`ZoneOffset`, ce que lit `MessageGrouping`) et par le
 * décalage UTC en minutes (ce que lit la Rivière).
 */
class MessageGroupingVectorsTest {

    private val cases = SharedFixtures.vectors("reading-modes/message-grouping.vectors.json")

    private fun turnsOf(input: JsonObject): List<GroupingTurn> =
        input.getValue("turns").jsonArray.map { it.jsonObject }.map { turn ->
            GroupingTurn(
                senderId = turn.getValue("senderId").jsonPrimitive.content,
                isSystem = turn["isSystem"]?.jsonPrimitive?.boolean ?: false,
                atMillis = turn.getValue("atMs").jsonPrimitive.long,
            )
        }

    private fun offsetMinutesOf(input: JsonObject): Double = input["dayOffsetMinutes"]?.jsonPrimitive?.double ?: 0.0

    private fun expectedOf(case: SharedFixtures.Vector): GroupBoundaries {
        val expected = case.expected!!.jsonObject
        return GroupBoundaries(
            heads = expected.getValue("heads").jsonArray.map { it.jsonPrimitive.boolean },
            tails = expected.getValue("tails").jsonArray.map { it.jsonPrimitive.boolean },
        )
    }

    @Test
    fun `les dix-sept vecteurs sont charges`() {
        assertThat(cases).hasSize(17)
        cases.forEach { assertThat(turnsOf(it.input)).isNotEmpty() }
    }

    @Test
    fun `chaque vecteur se rejoue par le calendrier du lecteur`() {
        cases.forEach { case ->
            val zone = ZoneOffset.ofTotalSeconds((offsetMinutesOf(case.input) * 60).toInt())
            assertWithMessage(case.label).that(MessageGroupingLaw.groupBoundaries(turnsOf(case.input), zone))
                .isEqualTo(expectedOf(case))
        }
    }

    @Test
    fun `chaque vecteur se rejoue par le decalage UTC en minutes`() {
        cases.forEach { case ->
            assertWithMessage(case.label)
                .that(MessageGroupingLaw.groupBoundaries(turnsOf(case.input), offsetMinutesOf(case.input)))
                .isEqualTo(expectedOf(case))
        }
    }

    @Test
    fun `la fenetre de silence est celle de la loi partagee`() {
        assertThat(MessageGroupingLaw.SILENCE_WINDOW_MILLIS).isEqualTo(180_000L)
    }
}
