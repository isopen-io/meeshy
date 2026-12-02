package me.meeshy.sdk.model.game

import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.testutil.SharedFixtures
import org.junit.Test

/**
 * `personal-mission.vectors.json` (#21268) : le miroir Kotlin tire la MÊME mission personnelle que la loi TS
 * (`packages/shared/utils/game/personal-mission.ts`) — plage de 3 h, gabarit, objectif, récompense — ou `null`. Sur
 * divergence, c'est le TS qui a raison.
 */
class GamePersonalMissionVectorsTest {

    private val cases: JsonArray =
        Json.parseToJsonElement(SharedFixtures.file("reading-modes/personal-mission.vectors.json").readText()).jsonArray

    private val capabilities = mapOf(
        "contacts" to MissionCapability.Contacts,
        "active-conversations" to MissionCapability.ActiveConversations,
        "communities" to MissionCapability.Communities,
        "multilingual" to MissionCapability.Multilingual,
    )

    private fun profileOf(raw: JsonObject?): MissionProfile? = raw?.let { profile ->
        MissionProfile(
            capabilities = profile["capabilities"]!!.jsonArray.map { capabilities.getValue(it.jsonPrimitive.content) }.toSet(),
            habits = profile["habits"]!!.jsonObject.mapValues { it.value.jsonPrimitive.double },
        )
    }

    private fun inputOf(raw: JsonObject): PersonalMissionInput = PersonalMissionInput(
        userId = raw["userId"]!!.jsonPrimitive.content,
        dayKey = raw["dayKey"]!!.jsonPrimitive.content,
        level = raw["level"]!!.jsonPrimitive.int,
        flameDays = raw["flameDays"]!!.jsonPrimitive.int,
        nowMinute = raw["nowMinute"]!!.jsonPrimitive.int,
        activeHours = (raw["activeHours"] as? JsonArray)?.map { it.jsonPrimitive.double },
        usage = raw["usage"]!!.jsonObject.mapValues { it.value.jsonPrimitive.double },
        multilingual = raw["multilingual"]!!.jsonPrimitive.boolean,
        excludedSignals = (raw["excludedSignals"] as? JsonArray)?.map { it.jsonPrimitive.content }?.toSet().orEmpty(),
        profile = profileOf(raw["profile"] as? JsonObject),
    )

    private fun expectedOf(raw: JsonObject): PersonalMissionDraw {
        val mission = raw["mission"]!!.jsonObject
        return PersonalMissionDraw(
            mission = DrawnMission(
                difficulty = MissionDifficulty.entries.first { it.name.lowercase() == mission["difficulty"]!!.jsonPrimitive.content },
                templateKey = mission["templateKey"]!!.jsonPrimitive.content,
                signal = mission["signal"]!!.jsonPrimitive.content,
                prism = mission["prism"]!!.jsonPrimitive.boolean,
                target = mission["target"]!!.jsonPrimitive.int,
                reward = mission["reward"]!!.jsonPrimitive.int,
                glory = mission["glory"]!!.jsonPrimitive.int,
            ),
            startMinute = raw["startMinute"]!!.jsonPrimitive.int,
            endMinute = raw["endMinute"]!!.jsonPrimitive.int,
        )
    }

    @Test
    fun `les quatorze vecteurs partages tirent la meme mission que la loi TS`() {
        assertWithMessage("vecteurs").that(cases).hasSize(14)
        cases.map { it.jsonObject }.forEach { case ->
            val label = case["_label"]!!.jsonPrimitive.content
            val expected = case["expected"]
            val actual = GamePersonalMissionLaw.draw(inputOf(case["input"]!!.jsonObject))
            if (expected == null || expected is JsonNull) {
                assertWithMessage(label).that(actual).isNull()
            } else {
                assertWithMessage(label).that(actual).isEqualTo(expectedOf(expected.jsonObject))
            }
        }
    }
}
