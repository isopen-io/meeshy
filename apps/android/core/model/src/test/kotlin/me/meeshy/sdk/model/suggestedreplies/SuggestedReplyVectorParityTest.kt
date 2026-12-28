package me.meeshy.sdk.model.suggestedreplies

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.intOrNull
import me.meeshy.sdk.testutil.stringOrNull
import org.junit.Test

/**
 * Les quatre lois des réponses suggérées (#22901–#22904) et leur prompt (#22906) rejoués sur les vecteurs ÉCRITS À LA MAIN que vitest
 * (`packages/shared/utils/__tests__/suggested-replies.test.ts`) et MeeshySDK rejouent aussi. Un écart d'un caractère
 * ferait reconnaître une situation, admettre un contenu protégé ou garder une puce sur une plateforme et pas sur une autre.
 */
class SuggestedReplyVectorParityTest {

    private val situation = SuggestedReplyVectors.cases("situation")
    private val plan = SuggestedReplyVectors.cases("plan")
    private val context = SuggestedReplyVectors.cases("context")
    private val output = SuggestedReplyVectors.cases("output")
    private val prompt = SuggestedReplyVectors.cases("prompt")

    @Test
    fun `the five shared files are read, and an empty loop cannot pass`() {
        assertThat(situation.size).isAtLeast(90)
        assertThat(plan.size).isAtLeast(30)
        assertThat(context.size).isAtLeast(23)
        assertThat(output.size).isAtLeast(24)
        assertThat(prompt.size).isAtLeast(10)
    }

    @Test
    fun `every situation vector reads the situation the TypeScript classifier reads`() {
        situation.forEach { case ->
            val input = case.input
            val observed = SuggestedReplySituations.classify(
                text = input.stringOrNull("text"),
                kind = input.stringOrNull("kind")?.let { SuggestedReplyItemKind.fromWire(it) ?: error("genre inconnu : $it") }
                    ?: SuggestedReplyItemKind.Text,
                language = input.stringOrNull("language"),
            )
            assertWithMessage(case.label).that(observed?.wire).isEqualTo(case.expected.stringOrNull())
        }
    }

    @Test
    fun `the situation vectors cover every situation and every language of the catalogue`() {
        val covered = situation.mapNotNull { it.expected.stringOrNull() }.toSet()
        assertThat(SuggestedReplySituation.entries.map { it.wire }.filterNot { it in covered }).isEmpty()
        val languages = situation.map { (it.input.stringOrNull("language") ?: "").take(2) }.toSet()
        assertThat(SuggestedReplyCatalog.LANGUAGES.filterNot { it in languages }).isEmpty()
    }

    @Test
    fun `every plan vector stays silent for the same reason, or anchors the same suggestion`() {
        plan.forEach { case ->
            val expected = case.expected?.jsonObject ?: error("${case.label} : attendu absent")
            val observed = SuggestedReplyPlanner.plan(SuggestedReplyVectors.planInput(case.input))
            when (expected.stringOrNull("kind")) {
                "silent" -> {
                    assertWithMessage(case.label).that(observed).isInstanceOf(SuggestedRepliesPlan.Silent::class.java)
                    assertWithMessage(case.label).that((observed as SuggestedRepliesPlan.Silent).reason.wire)
                        .isEqualTo(expected.stringOrNull("reason"))
                }
                "suggest" -> {
                    assertWithMessage(case.label).that(observed).isInstanceOf(SuggestedRepliesPlan.Suggest::class.java)
                    val suggest = observed as SuggestedRepliesPlan.Suggest
                    assertWithMessage("${case.label} : ancre").that(suggest.anchorId).isEqualTo(expected.stringOrNull("anchorId"))
                    assertWithMessage("${case.label} : langue").that(suggest.replyLanguage).isEqualTo(expected.stringOrNull("replyLanguage"))
                    assertWithMessage("${case.label} : situation").that(suggest.situation?.wire).isEqualTo(expected.stringOrNull("situation"))
                    assertWithMessage("${case.label} : plancher").that(suggest.floor.size)
                        .isEqualTo(expected["floorCount"]?.jsonPrimitive?.intOrNull)
                }
                else -> error("${case.label} : issue inconnue")
            }
        }
    }

    @Test
    fun `the plan vectors name each of the fourteen silences`() {
        val reasons = plan.mapNotNull { case ->
            case.expected?.jsonObject?.takeIf { it.stringOrNull("kind") == "silent" }?.stringOrNull("reason")
        }.toSet()
        assertThat(reasons).containsExactlyElementsIn(SuggestedReplySilenceReason.entries.map { it.wire })
    }

    @Test
    fun `every context vector builds the context the TypeScript law builds`() {
        context.forEach { case ->
            val observed = SuggestedReplyContexts.build(
                items = SuggestedReplyVectors.items(case.input),
                witness = SuggestedReplyVectors.witness(case.input),
                now = case.input["now"]?.jsonPrimitive?.content?.toLong() ?: error("${case.label} : now absent"),
            )
            val expected = SuggestedReplyVectors.context(case.expected?.jsonObject ?: error("${case.label} : attendu absent"))
            assertWithMessage("${case.label} : entrées").that(observed.entries.map(::readable))
                .containsExactlyElementsIn(expected.entries.map(::readable)).inOrder()
            assertWithMessage("${case.label} : protégés").that(observed.protectedIds).isEqualTo(expected.protectedIds)
            assertWithMessage("${case.label} : échéance").that(observed.expiresAt).isEqualTo(expected.expiresAt)
        }
    }

    @Test
    fun `every output vector keeps the replies the TypeScript law keeps`() {
        output.forEach { case ->
            val input = case.input
            val observed = SuggestedReplyOutput.accept(
                candidates = input["candidates"]?.jsonArray?.map(SuggestedReplyVectors::candidate).orEmpty(),
                replyLanguage = input.stringOrNull("replyLanguage") ?: error("${case.label} : langue absente"),
                incomingText = input.stringOrNull("incomingText"),
                floor = input["floor"]?.jsonArray?.map(SuggestedReplyVectors::reply).orEmpty(),
            )
            val expected = when (val value = case.expected) {
                null, is JsonNull -> null
                is JsonArray -> value.map(SuggestedReplyVectors::reply)
                else -> error("${case.label} : attendu illisible")
            }
            assertWithMessage(case.label).that(observed?.map(::readable)).isEqualTo(expected?.map(::readable))
        }
    }

    @Test
    fun `every prompt vector fills the templates in one literal pass, as TypeScript does`() {
        prompt.forEach { case ->
            val replyLanguage = case.input.stringOrNull("replyLanguage") ?: error("${case.label} : langue absente")
            val expected = case.expected?.jsonObject ?: error("${case.label} : attendu absent")
            assertWithMessage("${case.label} : instructions").that(SuggestedReplyPrompt.instructions(replyLanguage))
                .isEqualTo(expected.stringOrNull("instructions"))
            assertWithMessage("${case.label} : prompt")
                .that(SuggestedReplyPrompt.prompt(SuggestedReplyVectors.context(case.input), replyLanguage))
                .isEqualTo(expected.stringOrNull("prompt"))
        }
    }

    // Les types de la loi taisent leur texte dans `toString()` : un écart doit rester lisible ICI, et seulement ici.
    private fun readable(entry: SuggestedReplyContextEntry): String = "${entry.speaker}|${entry.text}|${entry.language}"

    private fun readable(reply: SuggestedReply): String = "${reply.stance.wire}|${reply.text}"
}
