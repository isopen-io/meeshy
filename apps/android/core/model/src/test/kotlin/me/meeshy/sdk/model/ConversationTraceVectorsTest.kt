package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.testutil.SharedFixtures
import me.meeshy.sdk.testutil.stringOrNull
import org.junit.Test

/**
 * La trace d'un regard (#26335) rejouée sur le MÊME fichier que TypeScript et Swift,
 * `packages/shared/fixtures/conversation-trace.vectors.json` : la phrase composée chez le lecteur, dans sa langue.
 */
class ConversationTraceVectorsTest {

    private val root: JsonObject = SharedFixtures.root("conversation-trace.vectors.json")

    @Test
    fun `chaque trace se dit mot pour mot comme la loi partagee`() {
        val vectors = root.getValue("text").jsonArray.map { it.jsonObject }
        assertThat(vectors.size).isAtLeast(44)
        vectors.forEach { vector ->
            val label = "${vector.stringOrNull("_label")} (${vector.stringOrNull("language")})"
            val trace = ConversationTraceMetadata.parse(vector.getValue("metadata"))
            assertWithMessage(label).that(trace).isNotNull()
            assertWithMessage(label)
                .that(ConversationTraceText.of(trace!!, vector.stringOrNull("language")))
                .isEqualTo(vector.stringOrNull("expected"))
        }
    }

    @Test
    fun `une metadonnee qui n est pas une trace ne se lit pas`() {
        val unreadable = root.getValue("unreadable").jsonArray
        assertThat(unreadable.size).isAtLeast(8)
        unreadable.forEach { assertWithMessage(it.toString()).that(ConversationTraceMetadata.parse(it)).isNull() }
        assertThat(ConversationTraceMetadata.parse(JsonNull)).isNull()
        assertThat(ConversationTraceMetadata.parse(null)).isNull()
    }
}
