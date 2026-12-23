package me.meeshy.core.kernel

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Test

/** Miroir Kotlin de la loi `packages/shared/utils/kernel-attempt-policy.ts`, sur ses vecteurs communs. */
class KernelAttemptPolicyTest {
    private val vectors: JsonObject = Json.parseToJsonElement(sharedFixture("kernel-attempt-policy.vectors.json")).jsonObject

    @Test
    fun `chaque echec a la consequence de la table`() {
        vectors.getValue("policy").jsonArray.map { it.jsonObject }.forEach { v ->
            val expected = v.getValue("expected").jsonObject
            val outcome = KernelAttemptPolicy.outcome(v.getValue("failures").jsonPrimitive.int, v.getValue("destroyAt").jsonPrimitive.int)
            val email = expected.getValue("email").let { if (it is JsonNull) null else it.jsonPrimitive.content }

            assertThat(outcome.lockForMs).isEqualTo(expected.getValue("lockForMs").jsonPrimitive.long)
            assertThat(outcome.email?.wire).isEqualTo(email)
            assertThat(outcome.destroy).isEqualTo(expected.getValue("destroy").jsonPrimitive.boolean)
        }
    }

    @Test
    fun `les essais restants et le temps minimal sont ceux de la table`() {
        vectors.getValue("before").jsonArray.map { it.jsonObject }.forEach { v ->
            val expected = v.getValue("expected").jsonObject
            val next = KernelAttemptPolicy.attemptsBeforeNextConsequence(v.getValue("failures").jsonPrimitive.int, v.getValue("destroyAt").jsonPrimitive.int)
            assertThat(next.attempts).isEqualTo(expected.getValue("attempts").jsonPrimitive.int)
            assertThat(next.consequence.wire).isEqualTo(expected.getValue("consequence").jsonPrimitive.content)
            expected["lockForMs"]?.let { assertThat(next.lockForMs).isEqualTo(it.jsonPrimitive.long) }
        }
        vectors.getValue("minimumTimeToDestroyMs").jsonArray.map { it.jsonObject }.forEach { v ->
            assertThat(KernelAttemptPolicy.minimumTimeToDestroyMs(v.getValue("destroyAt").jsonPrimitive.int))
                .isEqualTo(v.getValue("expected").jsonPrimitive.long)
        }
    }

    @Test
    fun `l'effacement se propose aux echecs de la table, et ne se retire plus`() {
        vectors.getValue("offersDestroy").jsonArray.map { it.jsonObject }.forEach { v ->
            assertThat(KernelAttemptPolicy.offersDestroy(v.getValue("failures").jsonPrimitive.int, v.getValue("destroyAt").jsonPrimitive.int))
                .isEqualTo(v.getValue("expected").jsonPrimitive.boolean)
        }
    }

    @Test
    fun `le dixieme echec detruit le coffre`() {
        assertThat(KernelAttemptPolicy.nextFailureDestroys(9)).isTrue()
        assertThat(KernelAttemptPolicy.nextFailureDestroys(8)).isFalse()
        assertThat(KernelAttemptPolicy.outcome(10).destroy).isTrue()
    }
}
