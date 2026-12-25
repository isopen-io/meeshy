package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.push.PushPayload
import org.junit.Test

class MessageMergePolicyTest {

    private fun message(
        content: String = "salut",
        editedAt: String? = null,
        isEdited: Boolean = editedAt != null,
        deletedAt: String? = null,
        deliveredCount: Int = 0,
        readCount: Int = 0,
        translations: List<ApiTextTranslation> = emptyList(),
        reactionSummary: Map<String, Int>? = null,
        attachments: List<ApiMessageAttachment> = emptyList(),
        sender: ApiMessageSender? = null,
        messageType: String = "text",
        consumedByMe: Boolean? = null,
        pinnedAt: String? = null,
    ) = ApiMessage(
        id = "m1",
        conversationId = "c1",
        senderId = "u1",
        content = content,
        messageType = messageType,
        isEdited = isEdited,
        editedAt = editedAt,
        deletedAt = deletedAt,
        createdAt = "2026-06-01T10:00:00Z",
        deliveredCount = deliveredCount,
        readCount = readCount,
        translations = translations,
        reactionSummary = reactionSummary,
        attachments = attachments,
        sender = sender,
        consumedByMe = consumedByMe,
        pinnedAt = pinnedAt,
    )

    private fun translation(language: String, text: String) =
        ApiTextTranslation(targetLanguage = language, translatedContent = text)

    @Test
    fun `the same message merged into itself is unchanged`() {
        val rich = message(
            translations = listOf(translation("en", "hi")),
            reactionSummary = mapOf("👍" to 2),
            attachments = listOf(ApiMessageAttachment(id = "a1", fileUrl = "https://cdn/a1.jpg")),
            sender = ApiMessageSender(userId = "u1", displayName = "Ana"),
            deliveredCount = 2,
            editedAt = "2026-06-01T10:05:00Z",
        )

        val outcome = MessageMergePolicy.merge(rich, rich)

        assertThat(outcome.changed).isFalse()
        assertThat(outcome.message).isEqualTo(rich)
    }

    @Test
    fun `a real server change is reported as changed`() {
        val outcome = MessageMergePolicy.merge(message(), message(reactionSummary = mapOf("❤️" to 1)))

        assertThat(outcome.changed).isTrue()
        assertThat(outcome.message.reactionSummary).containsExactly("❤️", 1)
    }

    @Test
    fun `an older edit snapshot never replaces a newer cached edit`() {
        val cached = message(content = "v2", editedAt = "2026-06-01T10:10:00Z", translations = listOf(translation("en", "v2 en")))
        val stale = message(content = "v1", editedAt = "2026-06-01T10:05:00Z")

        val outcome = MessageMergePolicy.merge(cached, stale)

        assertThat(outcome.message.content).isEqualTo("v2")
        assertThat(outcome.message.editedAt).isEqualTo("2026-06-01T10:10:00Z")
        assertThat(outcome.message.translations).containsExactly(translation("en", "v2 en"))
        assertThat(outcome.changed).isFalse()
    }

    @Test
    fun `a snapshot predating any edit does not revert the edited text`() {
        val cached = message(content = "v2", editedAt = "2026-06-01T10:10:00Z")

        val outcome = MessageMergePolicy.merge(cached, message(content = "v1"))

        assertThat(outcome.message.content).isEqualTo("v2")
        assertThat(outcome.message.isEdited).isTrue()
    }

    @Test
    fun `a newer server edit replaces the text and drops the stale translations`() {
        val cached = message(content = "v1", translations = listOf(translation("en", "v1 en")))
        val edited = message(content = "v2", editedAt = "2026-06-01T10:10:00Z")

        val outcome = MessageMergePolicy.merge(cached, edited)

        assertThat(outcome.message.content).isEqualTo("v2")
        assertThat(outcome.message.translations).isEmpty()
        assertThat(outcome.changed).isTrue()
    }

    @Test
    fun `delivery and read counters never go backwards`() {
        val cached = message(deliveredCount = 3, readCount = 2)

        val outcome = MessageMergePolicy.merge(cached, message(deliveredCount = 1, readCount = 0))

        assertThat(outcome.message.deliveredCount).isEqualTo(3)
        assertThat(outcome.message.readCount).isEqualTo(2)
        assertThat(outcome.changed).isFalse()
    }

    @Test
    fun `a deleted message is never resurrected by a snapshot that ignores the deletion`() {
        val tombstone = message(content = "", deletedAt = "2026-06-01T11:00:00Z")

        val outcome = MessageMergePolicy.merge(tombstone, message(content = "salut", translations = listOf(translation("en", "hi"))))

        assertThat(outcome.message.deletedAt).isEqualTo("2026-06-01T11:00:00Z")
        assertThat(outcome.message.content).isEmpty()
        assertThat(outcome.message.translations).isEmpty()
    }

    @Test
    fun `a pending edit keeps the local text against the server snapshot`() {
        val local = message(content = "corrigé", isEdited = true)

        val outcome = MessageMergePolicy.merge(
            local,
            message(content = "salut"),
            MessageMergeGuards(pendingEdit = true),
        )

        assertThat(outcome.message.content).isEqualTo("corrigé")
        assertThat(outcome.message.isEdited).isTrue()
        assertThat(outcome.changed).isFalse()
    }

    @Test
    fun `a pending delete keeps the local tombstone`() {
        val local = message(content = "", deletedAt = "2026-06-01T11:00:00Z")

        val outcome = MessageMergePolicy.merge(local, message(content = "salut"), MessageMergeGuards(pendingDelete = true))

        assertThat(outcome.message.deletedAt).isEqualTo("2026-06-01T11:00:00Z")
        assertThat(outcome.message.content).isEmpty()
    }

    @Test
    fun `a pending reaction keeps the optimistic summary`() {
        val local = message(reactionSummary = mapOf("🔥" to 1))

        val outcome = MessageMergePolicy.merge(local, message(reactionSummary = null), MessageMergeGuards(pendingReaction = true))

        assertThat(outcome.message.reactionSummary).containsExactly("🔥", 1)
    }

    @Test
    fun `without a pending reaction the served summary is authoritative even when emptied`() {
        val local = message(reactionSummary = mapOf("🔥" to 1))

        val outcome = MessageMergePolicy.merge(local, message(reactionSummary = null))

        assertThat(outcome.message.reactionSummary).isNull()
    }

    /** #14618 — réactions et épinglage d'un message chiffré voyagent en signaux : la passerelle, qui n'en sait rien, ne les efface pas. */
    @Test
    fun `a served page never erases the reactions nor the pin of an end to end message`() {
        val local = message(reactionSummary = mapOf("🔥" to 1), pinnedAt = "2026-06-01T12:00:00Z").copy(encryptionMode = "e2ee")

        val outcome = MessageMergePolicy.merge(local, message(reactionSummary = null, pinnedAt = null).copy(encryptionMode = "e2ee"))

        assertThat(outcome.message.reactionSummary).containsExactly("🔥", 1)
        assertThat(outcome.message.pinnedAt).isEqualTo("2026-06-01T12:00:00Z")
    }

    /** #24343 — écrit AVANT l'activation, le message est en clair mais ses réactions et son épingle voyagent désormais en signaux. */
    @Test
    fun `a served page never erases the reactions nor the pin of a clear message in a sealed conversation`() {
        val local = message(reactionSummary = mapOf("🔥" to 1), pinnedAt = "2026-06-01T12:00:00Z")

        val outcome = MessageMergePolicy.merge(
            local,
            message(reactionSummary = mapOf("👍" to 3), pinnedAt = null),
            MessageMergeGuards(signalsAreLocal = true),
        )

        assertThat(outcome.message.reactionSummary).containsExactly("🔥", 1)
        assertThat(outcome.message.pinnedAt).isEqualTo("2026-06-01T12:00:00Z")
        assertThat(outcome.changed).isFalse()
    }

    /** #24341 — la passerelle ne sait rien des réactions ni de l'épingle d'un message chiffré : ce qu'elle en sert est fabriqué. */
    @Test
    fun `a served page cannot plant a reaction nor a pin on an end to end message`() {
        val local = message().copy(encryptionMode = "e2ee")
        val forged = message(reactionSummary = mapOf("💔" to 1), pinnedAt = "2026-06-01T12:00:00Z")
            .copy(encryptionMode = "e2ee", pinnedBy = "u2", currentUserReactions = listOf("💔"), reactionCount = 1)

        val outcome = MessageMergePolicy.merge(local, forged)

        assertThat(outcome.message.reactionSummary).isNull()
        assertThat(outcome.message.currentUserReactions).isNull()
        assertThat(outcome.message.pinnedAt).isNull()
        assertThat(outcome.message.pinnedBy).isNull()
        assertThat(outcome.changed).isFalse()
    }

    /** #24341 (C2) — the gateway serves the sealed row WITHOUT its mode: `isEncrypted` alone seals it, as the vault reads it. */
    @Test
    fun `a served page cannot plant a reaction nor a pin on a sealed message served without its mode`() {
        val local = message().copy(isEncrypted = true)
        val forged = message(reactionSummary = mapOf("💔" to 1), pinnedAt = "2026-06-01T12:00:00Z").copy(isEncrypted = true, pinnedBy = "u2")

        val outcome = MessageMergePolicy.merge(local, forged)

        assertThat(outcome.message.reactionSummary).isNull()
        assertThat(outcome.message.pinnedAt).isNull()
        assertThat(outcome.message.pinnedBy).isNull()
    }

    @Test
    fun `a pending pin keeps the local pin state`() {
        val local = message(pinnedAt = "2026-06-01T12:00:00Z")

        val outcome = MessageMergePolicy.merge(local, message(pinnedAt = null), MessageMergeGuards(pendingPin = true))

        assertThat(outcome.message.pinnedAt).isEqualTo("2026-06-01T12:00:00Z")
    }

    @Test
    fun `over a write made during the page's flight, the row keeps its reactions and pin and disavows the page`() {
        val local = message(reactionSummary = mapOf("🔥" to 1), pinnedAt = "2026-06-01T12:00:00Z")

        val outcome = MessageMergePolicy.mergeOverFlightWrite(local, message(reactionSummary = null, pinnedAt = null))

        assertThat(outcome.message.reactionSummary).containsExactly("🔥", 1)
        assertThat(outcome.message.pinnedAt).isEqualTo("2026-06-01T12:00:00Z")
        assertThat(outcome.disavowed).isTrue()
    }

    @Test
    fun `over a write made during the page's flight, a page serving the same reactions and pin disavows nothing`() {
        val local = message(reactionSummary = mapOf("🔥" to 1), pinnedAt = "2026-06-01T12:00:00Z", readCount = 1)

        val outcome = MessageMergePolicy.mergeOverFlightWrite(
            local,
            message(reactionSummary = mapOf("🔥" to 1), pinnedAt = "2026-06-01T12:00:00Z", readCount = 2),
        )

        assertThat(outcome.message.readCount).isEqualTo(2)
        assertThat(outcome.disavowed).isFalse()
    }

    @Test
    fun `an ordinary merge disavows nothing, even under a pending reaction`() {
        val local = message(reactionSummary = mapOf("🔥" to 1))

        val outcome = MessageMergePolicy.merge(local, message(reactionSummary = null), MessageMergeGuards(pendingReaction = true))

        assertThat(outcome.disavowed).isFalse()
    }

    @Test
    fun `an opened view-once stays opened`() {
        val outcome = MessageMergePolicy.merge(message(consumedByMe = true), message(consumedByMe = null))

        assertThat(outcome.message.consumedByMe).isTrue()
    }

    private fun viewOnceWithContent(consumedByMe: Boolean? = null) = message(
        content = "secret",
        translations = listOf(translation("en", "secret-en")),
        attachments = listOf(ApiMessageAttachment(id = "a1", fileUrl = "https://cdn/a1.jpg", thumbnailUrl = "https://cdn/a1_t.jpg", originalName = "passeport.jpg", alt = "ma clé")),
        consumedByMe = consumedByMe,
    ).copy(
        isViewOnce = true,
        encryptedContent = "ciphertext==",
        location = SharedPlace(latitude = 48.85, longitude = 2.35),
        sticker = MessageSticker(emoji = "🔥"),
    )

    @Test
    fun `a served page does not rehydrate a view-once the reader already sealed`() {
        val sealed = ConversationEventDeltas.sealedAsOpened(viewOnceWithContent())

        val outcome = MessageMergePolicy.merge(sealed, viewOnceWithContent(consumedByMe = false))

        assertThat(outcome.message.consumedByMe).isTrue()
        assertThat(outcome.message.content).isEmpty()
        assertThat(outcome.message.translations).isEmpty()
        assertThat(outcome.message.encryptedContent).isNull()
        assertThat(outcome.message.location).isNull()
        assertThat(outcome.message.sticker).isNull()
        assertThat(outcome.message.attachments.single().fileUrl).isNull()
        assertThat(outcome.message.attachments.single().thumbnailUrl).isNull()
        assertThat(outcome.message.attachments.single().originalName).isNull()
        assertThat(outcome.changed).isFalse()
    }

    @Test
    fun `a view-once opened on another device while this one was offline is sealed by the withheld page`() {
        val cached = viewOnceWithContent()
        val withheld = message(content = "", consumedByMe = true).copy(isViewOnce = true)

        val merged = MessageMergePolicy.merge(cached, withheld).message

        assertThat(merged.consumedByMe).isTrue()
        assertThat(merged.content).isEmpty()
        assertThat(merged.translations).isEmpty()
        assertThat(merged.encryptedContent).isNull()
        assertThat(merged.location).isNull()
        assertThat(merged.sticker).isNull()
        assertThat(merged.attachments.all { it.fileUrl == null && it.thumbnailUrl == null && it.alt == null }).isTrue()
    }

    @Test
    fun `an ordinary message marked consumed is never emptied by the merge`() {
        val ordinary = message(content = "salut", consumedByMe = true)

        assertThat(MessageMergePolicy.merge(ordinary, message(content = "salut")).message.content).isEqualTo("salut")
    }

    @Test
    fun `a view-once not yet opened by the reader keeps the served content`() {
        val merged = MessageMergePolicy.merge(viewOnceWithContent(), viewOnceWithContent(consumedByMe = false)).message

        assertThat(merged.content).isEqualTo("secret")
        assertThat(merged.attachments.single().fileUrl).isEqualTo("https://cdn/a1.jpg")
    }

    @Test
    fun `a light socket echo does not erase the rich blocks of the cache`() {
        val rich = message(
            sender = ApiMessageSender(userId = "u1", displayName = "Ana"),
            attachments = listOf(ApiMessageAttachment(id = "a1", fileUrl = "https://cdn/a1.jpg")),
            messageType = "image",
        )

        val outcome = MessageMergePolicy.merge(rich, message())

        assertThat(outcome.message.sender?.displayName).isEqualTo("Ana")
        assertThat(outcome.message.attachments.map { it.id }).containsExactly("a1")
        assertThat(outcome.message.messageType).isEqualTo("image")
        assertThat(outcome.changed).isFalse()
    }

    @Test
    fun `a served attachment without address keeps the local file of the optimistic twin`() {
        val optimistic = message(attachments = listOf(ApiMessageAttachment(id = "up_1", fileUrl = "file:///data/photo.jpg")))
        val served = message(attachments = listOf(ApiMessageAttachment(id = "srv_1", fileUrl = null, mimeType = "image/jpeg")))

        val outcome = MessageMergePolicy.merge(optimistic, served)

        assertThat(outcome.message.attachments.single().id).isEqualTo("srv_1")
        assertThat(outcome.message.attachments.single().fileUrl).isEqualTo("file:///data/photo.jpg")
    }

    @Test
    fun `socket translations survive a snapshot of the same revision and the served one wins per language`() {
        val cached = message(translations = listOf(translation("en", "hi"), translation("es", "hola")))
        val served = message(translations = listOf(translation("en", "hello")))

        val outcome = MessageMergePolicy.merge(cached, served)

        assertThat(outcome.message.translations).containsExactly(translation("en", "hello"), translation("es", "hola")).inOrder()
    }

    @Test
    fun `a rich snapshot completes a minimal row`() {
        val minimal = MinimalMessageSeed("m1", "c1", "u1", "salut", "2026-06-01T10:00:00Z").toApiMessage()
        val rich = message(
            messageType = "image",
            sender = ApiMessageSender(userId = "u1", displayName = "Ana"),
            attachments = listOf(ApiMessageAttachment(id = "a1", fileUrl = "https://cdn/a1.jpg")),
        )

        val outcome = MessageMergePolicy.merge(minimal, rich)

        assertThat(outcome.message.messageType).isEqualTo("image")
        assertThat(outcome.message.sender?.displayName).isEqualTo("Ana")
        assertThat(outcome.message.attachments).hasSize(1)
        assertThat(outcome.changed).isTrue()
    }

    @Test
    fun `a push seed keeps the body only when it is the real text`() {
        val plain = PushPayload(type = "new_message", messageId = "m1", conversationId = "c1", senderId = "u1", body = "salut")
        val guarded = plain.copy(notificationLocKey = "MESSAGE_VIEW_ONCE")
        val media = plain.copy(firstAttachmentUrl = "https://cdn/a.jpg", body = "Photo")

        assertThat(MinimalMessageSeed.fromPush(plain)?.content).isEqualTo("salut")
        assertThat(MinimalMessageSeed.fromPush(guarded)?.content).isEmpty()
        assertThat(MinimalMessageSeed.fromPush(media)?.content).isEmpty()
    }

    @Test
    fun `a push that is not a new message has no seed`() {
        assertThat(MinimalMessageSeed.fromPush(PushPayload(type = "reaction", messageId = "m1", conversationId = "c1"))).isNull()
        assertThat(MinimalMessageSeed.fromPush(PushPayload(type = "new_message", conversationId = "c1"))).isNull()
    }

    private fun voice(transcription: String?) = ApiMessageAttachment(
        id = "v1",
        mimeType = "audio/m4a",
        fileUrl = "https://cdn/v1.m4a",
        transcription = transcription?.let { ApiAttachmentTranscription(text = it, language = "fr") },
    )

    @Test
    fun `a served page that predates Whisper never erases the transcription already held`() {
        val cached = message(attachments = listOf(voice("bonjour")))
        val served = message(attachments = listOf(voice(null)))

        val outcome = MessageMergePolicy.merge(cached, served)

        assertThat(outcome.message.attachments.single().transcription?.text).isEqualTo("bonjour")
    }

    @Test
    fun `a served re-transcription replaces the one held`() {
        val cached = message(attachments = listOf(voice("bonjour")))
        val served = message(attachments = listOf(voice("bonjour a tous")))

        val outcome = MessageMergePolicy.merge(cached, served)

        assertThat(outcome.message.attachments.single().transcription?.text).isEqualTo("bonjour a tous")
    }

    @Test
    fun `a served page without cloned tracks keeps the ones already received`() {
        val withTrack = voice(null).copy(
            translations = mapOf("es" to ApiAttachmentTranslation(type = "audio", url = "https://cdn/es.mp3")),
        )
        val outcome = MessageMergePolicy.merge(message(attachments = listOf(withTrack)), message(attachments = listOf(voice(null))))

        assertThat(outcome.message.attachments.single().translations?.keys).containsExactly("es")
    }

    private fun trace(count: Int, updatedAt: String?, lifetimeSeconds: Int? = null, lifetimeEndsAt: String? = null) = ApiMessage(
        id = "m1",
        conversationId = "c1",
        senderId = "p1",
        content = "Awa a épié la conversation · $count fois",
        messageType = "system",
        messageSource = "system",
        createdAt = "2026-06-01T10:00:00Z",
        updatedAt = updatedAt,
        lifetimeSeconds = lifetimeSeconds,
        lifetimeEndsAt = lifetimeEndsAt,
        metadata = Json.parseToJsonElement(
            """{"kind":"conversation-trace","action":"peek","count":$count,"actor":{"participantId":"p1","displayName":"Awa","isAnonymous":false}}""",
        ).jsonObject,
    )

    @Test
    fun `a page read before a trace was counted again never brings it back`() {
        val cached = trace(count = 3, updatedAt = "2026-06-01T10:02:00Z")
        val late = trace(count = 2, updatedAt = "2026-06-01T10:01:00Z")

        val outcome = MessageMergePolicy.merge(cached, late)

        assertThat(outcome.message.conversationTrace?.count).isEqualTo(3)
        assertThat(outcome.message.content).isEqualTo("Awa a épié la conversation · 3 fois")
        assertThat(outcome.changed).isFalse()
    }

    @Test
    fun `a page read after a trace was counted again tells the new count and its lifetime`() {
        val cached = trace(count = 2, updatedAt = "2026-06-01T10:01:00Z", lifetimeSeconds = 3600, lifetimeEndsAt = "2026-06-01T11:01:00Z")
        val served = trace(count = 3, updatedAt = "2026-06-01T10:02:00Z")

        val merged = MessageMergePolicy.merge(cached, served).message

        assertThat(merged.conversationTrace?.count).isEqualTo(3)
        assertThat(merged.isEdited).isFalse()
        assertThat(merged.lifetimeSeconds).isNull()
        assertThat(merged.lifetimeEndsAt).isNull()
    }

    @Test
    fun `a line without a date never replaces a dated one`() {
        val cached = trace(count = 3, updatedAt = "2026-06-01T10:02:00Z")
        assertThat(MessageMergePolicy.merge(cached, trace(count = 1, updatedAt = null)).message.conversationTrace?.count).isEqualTo(3)
    }

    @Test
    fun `a reply served with nothing left to show of what it quotes loses the quote, once`() {
        val cached = message().copy(replyToId = "m0", replyTo = ApiMessageReplyPreview(id = "m0", content = "avant"))
        val served = message().copy(replyToId = "m0", quoteWithdrawn = true)

        val outcome = MessageMergePolicy.merge(cached, served)

        assertThat(outcome.message.replyTo).isNull()
        assertThat(outcome.message.replyToId).isEqualTo("m0")
        assertThat(outcome.message.content).isEqualTo("salut")
        assertThat(outcome.changed).isTrue()
        assertThat(MessageMergePolicy.merge(outcome.message, served).changed).isFalse()
    }

    @Test
    fun `a payload that says nothing of the quote leaves it alone, whether or not it names the quoted message`() {
        val cached = message().copy(replyToId = "m0", replyTo = ApiMessageReplyPreview(id = "m0", content = "avant"))

        for (served in listOf(message(), message().copy(replyToId = "m0"))) {
            val outcome = MessageMergePolicy.merge(cached, served)

            assertThat(outcome.message.replyTo?.content).isEqualTo("avant")
            assertThat(outcome.changed).isFalse()
        }
    }

    @Test
    fun `a page gives back the quote a former edit had lost`() {
        val cached = message().copy(replyToId = "m0")

        val outcome = MessageMergePolicy.merge(
            cached,
            message().copy(replyToId = "m0", replyTo = ApiMessageReplyPreview(id = "m0", content = "avant")),
        )

        assertThat(outcome.message.replyTo?.content).isEqualTo("avant")
    }

    @Test
    fun `the common deadline once known is never forgotten`() {
        val cached = message().copy(lifetimeSeconds = 3600, lifetimeEndsAt = "2026-06-01T11:00:00Z")

        val waiting = MessageMergePolicy.merge(cached, message().copy(lifetimeSeconds = 3600))
        val light = MessageMergePolicy.merge(cached, message())

        listOf(waiting, light).forEach { outcome ->
            assertThat(outcome.message.lifetimeSeconds).isEqualTo(3600)
            assertThat(outcome.message.lifetimeEndsAt).isEqualTo("2026-06-01T11:00:00Z")
            assertThat(outcome.changed).isFalse()
        }
    }

    @Test
    fun `a served deadline completes a message that was waiting to be received`() {
        val cached = message().copy(lifetimeSeconds = 3600)
        val served = message().copy(lifetimeSeconds = 3600, lifetimeEndsAt = "2026-06-01T11:00:00Z")

        assertThat(MessageMergePolicy.merge(cached, served).message.lifetimeEndsAt).isEqualTo("2026-06-01T11:00:00Z")
    }
}
