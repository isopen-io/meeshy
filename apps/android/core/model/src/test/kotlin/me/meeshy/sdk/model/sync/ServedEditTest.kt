package me.meeshy.sdk.model.sync

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageReplyPreview
import org.junit.Test

class ServedEditTest {

    private fun trace(count: Int, updatedAt: String, isEdited: Boolean = false) = ApiMessage(
        id = "m1",
        conversationId = "c1",
        content = "Awa a épié la conversation · $count fois",
        messageType = "system",
        messageSource = "system",
        createdAt = "2026-12-24T10:00:00.000Z",
        updatedAt = updatedAt,
        isEdited = isEdited,
        editedAt = updatedAt.takeIf { isEdited },
        metadata = Json.parseToJsonElement(
            """{"kind":"conversation-trace","action":"peek","count":$count,"actor":{"participantId":"p1","displayName":"Awa","isAnonymous":false}}""",
        ).jsonObject,
    )

    private fun text(
        content: String,
        editedAt: String? = null,
        expiresAt: String? = null,
        lifetimeSeconds: Int? = null,
        lifetimeEndsAt: String? = null,
    ) = ApiMessage(
        id = "m2",
        conversationId = "c1",
        content = content,
        createdAt = "2026-12-24T10:00:00.000Z",
        isEdited = editedAt != null,
        editedAt = editedAt,
        expiresAt = expiresAt,
        lifetimeSeconds = lifetimeSeconds,
        lifetimeEndsAt = lifetimeEndsAt,
    )

    @Test
    fun `a trace counted once more is replaced in place and never says it was edited`() {
        val stored = trace(count = 2, updatedAt = "2026-12-24T10:01:00.000Z")
        val rewritten = trace(count = 3, updatedAt = "2026-12-24T10:02:00.000Z", isEdited = true)
            .copy(createdAt = "2026-12-24T10:02:00.000Z")

        val applied = ServedEdit.applied(stored, rewritten)

        assertThat(applied.conversationTrace?.count).isEqualTo(3)
        assertThat(applied.isEdited).isFalse()
        assertThat(applied.editedAt).isNull()
        assertThat(applied.createdAt).isEqualTo("2026-12-24T10:00:00.000Z")
    }

    @Test
    fun `a late rewrite never brings a trace back to an older count`() {
        val stored = trace(count = 3, updatedAt = "2026-12-24T10:02:00.000Z")
        val late = trace(count = 2, updatedAt = "2026-12-24T10:01:00.000Z")

        assertThat(ServedEdit.applied(stored, late)).isSameInstanceAs(stored)
    }

    @Test
    fun `the same rewrite applied twice leaves the same line`() {
        val rewritten = trace(count = 3, updatedAt = "2026-12-24T10:02:00.000Z", isEdited = true)
        val once = ServedEdit.applied(trace(count = 2, updatedAt = "2026-12-24T10:01:00.000Z"), rewritten)

        assertThat(ServedEdit.applied(once, rewritten)).isEqualTo(once)
    }

    @Test
    fun `a lifetime switched off leaves a system line with its rewrite`() {
        val stored = trace(count = 1, updatedAt = "2026-12-24T10:01:00.000Z")
            .copy(lifetimeSeconds = 3600, lifetimeEndsAt = "2026-12-24T11:00:00.000Z")
        val rewritten = trace(count = 2, updatedAt = "2026-12-24T10:02:00.000Z")

        val applied = ServedEdit.applied(stored, rewritten)

        assertThat(applied.lifetimeSeconds).isNull()
        assertThat(applied.lifetimeEndsAt).isNull()
    }

    @Test
    fun `a rewritten line starts over with the lifetime it is served`() {
        val stored = trace(count = 1, updatedAt = "2026-12-24T10:01:00.000Z")
            .copy(lifetimeSeconds = 3600, lifetimeEndsAt = "2026-12-24T11:00:00.000Z")
        val rewritten = trace(count = 2, updatedAt = "2026-12-24T10:50:00.000Z")
            .copy(lifetimeSeconds = 7200, lifetimeEndsAt = "2026-12-24T12:50:00.000Z")

        val applied = ServedEdit.applied(stored, rewritten)

        assertThat(applied.lifetimeSeconds).isEqualTo(7200)
        assertThat(applied.lifetimeEndsAt).isEqualTo("2026-12-24T12:50:00.000Z")
    }

    @Test
    fun `the same rewrite delivered again never forgets the deadline served meanwhile`() {
        val rewritten = trace(count = 2, updatedAt = "2026-12-24T10:02:00.000Z")
        val read = rewritten.copy(lifetimeSeconds = 3600, lifetimeEndsAt = "2026-12-24T11:05:00.000Z")

        val applied = ServedEdit.applied(read, rewritten)

        assertThat(applied.lifetimeSeconds).isEqualTo(3600)
        assertThat(applied.lifetimeEndsAt).isEqualTo("2026-12-24T11:05:00.000Z")
        assertThat(applied.createdAt).isEqualTo(read.createdAt)
    }

    @Test
    fun `an edited text keeps the deadlines its frame does not carry`() {
        val stored = text(
            "salut",
            expiresAt = "2026-12-24T10:30:00.000Z",
            lifetimeSeconds = 3600,
            lifetimeEndsAt = "2026-12-24T11:00:00.000Z",
        ).copy(ephemeralDuration = 1800)

        val applied = ServedEdit.applied(stored, text("salut à tous", editedAt = "2026-12-24T10:05:00.000Z"))

        assertThat(applied.content).isEqualTo("salut à tous")
        assertThat(applied.isEdited).isTrue()
        assertThat(applied.expiresAt).isEqualTo("2026-12-24T10:30:00.000Z")
        assertThat(applied.ephemeralDuration).isEqualTo(1800)
        assertThat(applied.lifetimeSeconds).isEqualTo(3600)
        assertThat(applied.lifetimeEndsAt).isEqualTo("2026-12-24T11:00:00.000Z")
    }

    private fun reply(quoted: String = "avant") =
        text("d'accord").copy(replyToId = "m0", replyTo = ApiMessageReplyPreview(id = "m0", content = quoted))

    @Test
    fun `an edited reply keeps the quote its frame does not mention`() {
        val applied = ServedEdit.applied(reply(), text("entendu", editedAt = "2026-12-24T10:05:00.000Z"))

        assertThat(applied.content).isEqualTo("entendu")
        assertThat(applied.replyToId).isEqualTo("m0")
        assertThat(applied.replyTo?.content).isEqualTo("avant")
    }

    @Test
    fun `an edited reply lets go of the quote its frame withdraws, and keeps what it named`() {
        val frame = text("entendu", editedAt = "2026-12-24T10:05:00.000Z").copy(quoteWithdrawn = true)

        val applied = ServedEdit.applied(reply(), frame)

        assertThat(applied.content).isEqualTo("entendu")
        assertThat(applied.replyTo).isNull()
        assertThat(applied.replyToId).isEqualTo("m0")
        assertThat(applied.quoteWithdrawn).isFalse()
    }

    @Test
    fun `the quote an edit serves replaces the one the line held`() {
        val frame = reply(quoted = "corrigé").copy(content = "entendu", isEdited = true, editedAt = "2026-12-24T10:05:00.000Z")

        assertThat(ServedEdit.applied(reply(), frame).replyTo?.content).isEqualTo("corrigé")
    }

    @Test
    fun `an edited text is dated by its edit and not by its last write`() {
        val stored = text("recent", editedAt = "2026-12-24T10:05:00.000Z").copy(updatedAt = "2026-12-24T10:05:00.000Z")
        val late = text("vieux", editedAt = "2026-12-24T10:04:00.000Z").copy(updatedAt = "2026-12-24T10:09:00.000Z")

        assertThat(ServedEdit.applied(stored, late)).isSameInstanceAs(stored)
    }
}
