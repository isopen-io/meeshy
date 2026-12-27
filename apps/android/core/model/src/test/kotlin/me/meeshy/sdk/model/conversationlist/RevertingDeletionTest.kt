package me.meeshy.sdk.model.conversationlist

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiConversationLastMessage
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.CaptureNoticeMetadata
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import org.junit.Test

class RevertingDeletionTest {

    private fun row(id: String?, text: String, author: String? = "Alice", translations: Map<String, String>? = null) =
        ApiConversation(
            id = "c1", type = "group",
            lastMessage = id?.let {
                ApiConversationLastMessage(id = it, content = text, senderName = author, createdAt = "2026-10-01T10:00:00.000Z")
            },
            lastMessageTranslations = translations,
        )

    @Test fun `le dernier message supprime revient au precedent tenu, en bloc`() {
        val current = row("m2", "second", author = "Bob", translations = mapOf("en" to "second"))
        val previous = row("m1", "premier", author = "Alice").lastMessageFacet()

        val reverted = current.revertingDeletion("m2", previous)!!

        assertThat(reverted.lastMessage?.id).isEqualTo("m1")
        assertThat(reverted.lastMessage?.content).isEqualTo("premier")
        assertThat(reverted.lastMessage?.senderName).isEqualTo("Alice")
        assertThat(reverted.lastMessageTranslations).isNull()
    }

    @Test fun `remplacant inconnu videe la ligne`() {
        val reverted = row("m2", "second", translations = mapOf("en" to "x")).revertingDeletion("m2", null)!!
        assertThat(reverted.lastMessage).isNull()
        assertThat(reverted.lastMessageTranslations).isNull()
    }

    @Test fun `un remplacant qui est encore le message supprime vide la ligne`() {
        assertThat(row("m2", "second").revertingDeletion("m2", row("m2", "second").lastMessageFacet())!!.lastMessage).isNull()
    }

    @Test fun `un remplacant sans identifiant vide la ligne`() {
        val nameless = row("m1", "premier").lastMessageFacet()!!.copy(id = null)
        assertThat(row("m2", "second").revertingDeletion("m2", nameless)!!.lastMessage).isNull()
    }

    @Test fun `un conversation updated plus recent n'est pas ecrase`() {
        assertThat(row("m3", "troisieme").revertingDeletion("m2", row("m1", "premier").lastMessageFacet())).isNull()
    }

    @Test fun `une ligne sans dernier message n'est pas touchee`() {
        assertThat(row(null, "").revertingDeletion("m2", row("m1", "premier").lastMessageFacet())).isNull()
    }

    private fun message(id: String = "m1") = ApiMessage(id = id, conversationId = "c1", senderId = "bob", content = "premier", createdAt = "2026-10-01T10:00:00.000Z")

    private val now = isoToEpochMillisOrNull("2026-10-01T12:00:00.000Z")!!

    @Test fun `un message vivant peut etre l'apercu`() {
        assertThat(message().isListPreviewCandidate(now)).isTrue()
        assertThat(message().copy(expiresAt = "2026-10-01T12:00:01.000Z").isListPreviewCandidate(now)).isTrue()
    }

    @Test fun `ni un message supprime, ni un expire, ni un avis de capture n'est un apercu`() {
        val notice = message().copy(
            messageType = "system",
            metadata = buildJsonObject {
                put("kind", CaptureNoticeMetadata.KIND)
            },
        )

        assertThat(message().copy(deletedAt = "2026-10-01T11:00:00.000Z").isListPreviewCandidate(now)).isFalse()
        assertThat(message().copy(expiresAt = "2026-10-01T12:00:00.000Z").isListPreviewCandidate(now)).isFalse()
        assertThat(notice.isListPreviewCandidate(now)).isFalse()
    }
}
