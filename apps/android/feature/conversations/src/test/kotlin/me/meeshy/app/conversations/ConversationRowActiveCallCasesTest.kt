package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.preview.ConversationActiveCall
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * #24314 — la ligne Android REJOUE les cas `active-call*` du fichier commun aux trois composeurs
 * (`packages/shared/fixtures/conversation-preview-cases.json`), avec le catalogue français de l'application.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr")
class ConversationRowActiveCallCasesTest {

    private fun sharedText(path: String): String =
        generateSequence(File(".").absoluteFile) { it.parentFile }
            .map { File(it, path) }
            .firstOrNull { it.isFile }
            ?.readText()
            ?: error("Fichier partagé introuvable : $path")

    private val cases: List<JsonObject> =
        Json.parseToJsonElement(sharedText("packages/shared/fixtures/conversation-preview-cases.json"))
            .jsonObject.getValue("cases").jsonArray
            .map { it.jsonObject }
            .filter { it.text("id").startsWith("active-call") }

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

    private fun JsonObject.obj(key: String): JsonObject? = this[key]?.takeUnless { it is JsonNull }?.jsonObject

    private fun activeCallOf(input: JsonObject): ConversationActiveCall {
        val call = checkNotNull(input.obj("activeCall"))
        return ConversationActiveCall(
            id = call.text("id"),
            kind = call.text("kind"),
            participantCount = call.text("participantCount").toInt(),
            startedAt = call.text("startedAt"),
        )
    }

    private fun named(res: Int): String = RuntimeEnvironment.getApplication().getString(res)

    private fun lineOf(call: ConversationActiveCall): RowCallLine? =
        RowCallLine.of(
            call = call,
            isLocked = false,
            audioName = named(R.string.row_call_live_audio),
            videoName = named(R.string.row_call_live_video),
        )

    @Test
    fun `le fichier commun est lu et porte des cas d'appel en cours`() {
        assertThat(cases.map { it.text("id") }).containsAtLeast("active-call", "active-call-one-video")
    }

    @Test
    fun `chaque cas d'appel en cours rend le texte, l'icône et le ton du contrat`() {
        cases.forEach { case ->
            val id = case.text("id")
            val input = case.getValue("input").jsonObject
            val expected = case.getValue("expected").jsonObject

            // La frappe d'un cas ne descend pas ici : comme sur iOS (`ConversationRowLine2Kind`), la rangée la
            // tranche AVANT l'aperçu composé — témoin `la frappe et le brouillon gardent la ligne 2`.
            val preview = conversationRowPreview(
                typingLine = null,
                draft = null,
                summary = SummaryLine(text = "Bonjour", kind = MessageSummaryKind.STANDARD),
                call = lineOf(activeCallOf(input)),
            )

            val segment = expected.getValue("segments").jsonArray.single().jsonObject.text("text")
            assertWithMessage(id).that(preview.text).isEqualTo(segment)
            assertWithMessage(id).that(preview.call?.iconKey).isEqualTo(expected.text("icon"))
            assertWithMessage(id).that("${preview.call?.glyph} ${preview.text}").isEqualTo(case.text("text"))
        }
    }

    @Test
    fun `l'appel en cours prime sur le dernier message traduit`() {
        val preview = conversationRowPreview(
            typingLine = null,
            draft = null,
            summary = SummaryLine(text = "Bonjour (traduit)", kind = MessageSummaryKind.STANDARD),
            call = lineOf(ConversationActiveCall("c1", "audio", 2, "2026-09-23T09:58:00.000Z")),
        )

        assertThat(preview.text).isEqualTo("En appel audio")
    }

    @Test
    fun `le compteur ne paraît qu'au-delà de deux`() {
        val texts = (0..3).map { lineOf(ConversationActiveCall("c1", "video", it, "x"))?.text }

        assertThat(texts).containsExactly(
            "En appel vidéo",
            "En appel vidéo",
            "En appel vidéo",
            "En appel vidéo 3 👥",
        ).inOrder()
    }

    @Test
    fun `la frappe et le brouillon gardent la ligne 2, l'appel ne remplace que le dernier message`() {
        val call = lineOf(ConversationActiveCall("c1", "audio", 3, "x"))
        val summary = SummaryLine(text = "Bonjour", kind = MessageSummaryKind.STANDARD)

        val typing = conversationRowPreview(typingLine = "Ali écrit…", draft = null, summary = summary, call = call)
        val draft = conversationRowPreview(
            typingLine = null,
            draft = DraftPreview(label = "Brouillon :", body = "à suivre"),
            summary = summary,
            call = call,
        )

        assertThat(typing.text).isEqualTo("Ali écrit…")
        assertThat(typing.call).isNull()
        assertThat(draft.call).isNull()
    }

    @Test
    fun `une ligne verrouillée, sans appel ou sans identifiant ne dit rien de l'appel`() {
        val call = ConversationActiveCall("c1", "audio", 2, "x")

        assertThat(RowCallLine.of(call, true, "A", "V")).isNull()
        assertThat(RowCallLine.of(null, false, "A", "V")).isNull()
        assertThat(RowCallLine.of(call.copy(id = " "), false, "A", "V")).isNull()
    }
}
