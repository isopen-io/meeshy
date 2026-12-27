package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.serialization.decodeFromString
import me.meeshy.sdk.media.MediaLocationRefusal
import me.meeshy.sdk.media.MediaLoss
import me.meeshy.sdk.media.MediaOnlineOnly
import me.meeshy.sdk.media.MediaRefusal
import me.meeshy.sdk.media.MediaServerUnavailable
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.PendingMediaPreview
import me.meeshy.sdk.media.PendingMediaPreviewing
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef
import me.meeshy.sdk.model.sticker.ref.ProviderMediaSource
import me.meeshy.sdk.model.SendMessageRequest
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.outbox.OutboxDependencyKey
import me.meeshy.sdk.outbox.OutboxIds
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxState
import me.meeshy.sdk.outbox.kindEnum
import me.meeshy.sdk.outbox.stateEnum
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Characterisation of the send lifecycle as it behaved inside the monolithic repository: the
 * optimistic `SENDING` bubble, the queued `SEND_MESSAGE`, the ACK, the failure and the retry.
 */
@RunWith(RobolectricTestRunner::class)
class MessageSendCoordinatorTest {

    private val sender = MeeshyUser(id = "me", username = "atabeth", displayName = "Atabeth", avatar = "https://cdn/a.png")

    private fun coordinator(harness: MessageCollaboratorHarness) =
        MessageSendCoordinator(harness.database, harness.database.messageDao(), harness.outbox, harness.clock)

    private suspend fun MessageCollaboratorHarness.queuedRequest(conversationId: String = "c1"): SendMessageRequest =
        MeeshyApi.json.decodeFromString<SendMessageRequest>(
            outbox.deliverable(OutboxLanes.forMessage(conversationId)).last().payload,
        )

    @Test
    fun `the bubble, the wire request and the outbox row share one cid identity`() = runHarnessTest { harness ->
        val cid = coordinator(harness).sendOptimistic("c1", "salut", "fr", sender)

        assertThat(cid).startsWith("cid_")
        assertThat(harness.cachedMessage(cid).clientMessageId).isEqualTo(cid)
        assertThat(harness.queuedRequest().clientMessageId).isEqualTo(cid)
        assertThat(harness.outbox.deliverable("message:c1").map { it.cmid }).containsExactly(cid)
    }

    @Test
    fun `the bubble appears as SENDING at the clock instant, signed by the sender`() = runHarnessTest { harness ->
        val cid = coordinator(harness).sendOptimistic("c1", "salut", "fr", sender)

        val row = harness.database.messageDao().find(cid)!!
        assertThat(row.sendState).isEqualTo(LocalSendState.SENDING.name)
        assertThat(row.createdAt).isEqualTo(harness.clock.now)
        assertThat(row.cachedAt).isEqualTo(harness.clock.now)
        val bubble = harness.cachedMessage(cid)
        assertThat(bubble.createdAt).isEqualTo(Instant.ofEpochMilli(harness.clock.now).toString())
        assertThat(bubble.senderId).isEqualTo("me")
        assertThat(bubble.content).isEqualTo("salut")
        assertThat(bubble.originalLanguage).isEqualTo("fr")
        assertThat(bubble.sender).isEqualTo(
            ApiMessageSender(userId = "me", displayName = "Atabeth", username = "atabeth", avatar = "https://cdn/a.png"),
        )
    }

    @Test
    fun `a send is queued as SEND_MESSAGE on its own conversation lane and no other`() = runHarnessTest { harness ->
        coordinator(harness).sendOptimistic("c1", "salut", "fr", sender)

        val queued = harness.outbox.deliverable("message:c1").single()
        assertThat(queued.kindEnum).isEqualTo(OutboxKind.SEND_MESSAGE)
        assertThat(queued.targetId).isEqualTo("c1")
        assertThat(harness.outbox.deliverable("message:c2")).isEmpty()
    }

    @Test
    fun `a shared place travels on the bubble and on the request, and survives a retry`() = runHarnessTest { harness ->
        val place = SharedPlace(48.8566, 2.3522, name = "Tour Eiffel", address = "Paris", category = "landmark")
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "", "fr", sender, location = place)

        assertThat(harness.cachedMessage(cid).location).isEqualTo(place)
        assertThat(harness.queuedRequest().location).isEqualTo(place)
        assertThat(harness.queuedRequest().content).isEmpty()

        coordinator.markSendFailed(cid)
        harness.outbox.discard(cid)
        coordinator.retrySend(cid)
        assertThat(harness.queuedRequest().location).isEqualTo(place)
    }

    @Test
    fun `#14334 a sticker travels on the bubble and on the request, and survives a retry`() = runHarnessTest { harness ->
        val sticker = MessageSticker(templateId = "mee.mee-coucou", emoji = "👋")
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "", "fr", sender, messageType = "image", sticker = sticker)

        assertThat(harness.cachedMessage(cid).sticker).isEqualTo(sticker)
        assertThat(harness.queuedRequest().sticker).isEqualTo(sticker)
        assertThat(harness.outbox.deliverable("message:c1").single().payload).contains("\"sticker\":{\"templateId\":\"mee.mee-coucou\",\"emoji\":\"👋\"}")

        coordinator.markSendFailed(cid)
        harness.outbox.discard(cid)
        coordinator.retrySend(cid)
        assertThat(harness.queuedRequest().sticker).isEqualTo(sticker)
    }

    @Test
    fun `#22297 retrying a sealed bubble that has no outbox row never queues its placeholder in clear`() = runHarnessTest { harness ->
        val sealed = ApiMessage(
            id = "cid_kept", conversationId = "c1", senderId = "me", content = "[Encrypted]",
            clientMessageId = "cid_kept", isEncrypted = true, encryptionMode = "e2ee",
        )
        harness.database.messageDao().upsertAll(listOf(MessageEntityFactory.local(sealed, harness.clock.now, LocalSendState.FAILED)))

        coordinator(harness).retrySend("cid_kept")

        assertThat(harness.cachedSendState("cid_kept")).isEqualTo(LocalSendState.FAILED.name)
        assertThat(harness.outbox.deliverable("message:c1")).isEmpty()
    }

    @Test
    fun `#22993 a GIF by its reference is queued offline as it is drawn, with no piece to wait for`() = runHarnessTest { harness ->
        val gif = MessageSticker.of(ProviderMediaRef.fromSource(ProviderMediaSource("klipy", "gif", "chat-roux", "Chat roux", 480, 350))!!)
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "", "fr", sender, messageType = MessageSticker.MESSAGE_TYPE, sticker = gif)

        assertThat(harness.cachedMessage(cid).servedSticker).isEqualTo(gif)
        assertThat(harness.queuedRequest().sticker).isEqualTo(gif)
        assertThat(harness.queuedRequest().messageType).isEqualTo("sticker")
        assertThat(harness.queuedRequest().attachmentIds).isNull()
        assertThat(harness.outbox.deliverable("message:c1").single().payload).doesNotContain("http")
    }

    @Test
    fun `#14334 a message without sticker sends no sticker key`() = runHarnessTest { harness ->
        coordinator(harness).sendOptimistic("c1", "salut", "fr", sender)
        assertThat(harness.outbox.deliverable("message:c1").single().payload).doesNotContain("sticker")
    }

    @Test
    fun `a text send carries no place`() = runHarnessTest { harness ->
        coordinator(harness).sendOptimistic("c1", "salut", "fr", sender)
        assertThat(harness.queuedRequest().location).isNull()
    }

    @Test
    fun `reply, story reply and forward references travel on the bubble and on the request`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)

        val reply = coordinator.sendOptimistic("c1", "salut", "fr", sender, replyToId = "r1")
        assertThat(harness.cachedMessage(reply).replyToId).isEqualTo("r1")
        assertThat(harness.queuedRequest().replyToId).isEqualTo("r1")

        val story = coordinator.sendOptimistic("c2", "salut", "fr", sender, storyReplyToId = "s1")
        assertThat(harness.cachedMessage(story).storyReplyToId).isEqualTo("s1")
        assertThat(harness.queuedRequest("c2").storyReplyToId).isEqualTo("s1")

        val forward = coordinator.sendOptimistic(
            "c3", "salut", "fr", sender, forwardedFromId = "f1", forwardedFromConversationId = "fc1",
        )
        val bubble = harness.cachedMessage(forward)
        assertThat(bubble.forwardedFromId).isEqualTo("f1")
        assertThat(bubble.forwardedFromConversationId).isEqualTo("fc1")
        val request = harness.queuedRequest("c3")
        assertThat(request.forwardedFromId).isEqualTo("f1")
        assertThat(request.forwardedFromConversationId).isEqualTo("fc1")
    }

    @Test
    fun `a request carries ONE relation, as on iOS - the story wins over the reply, the reply over the forward`() = runHarnessTest { harness ->
        coordinator(harness).sendOptimistic(
            "c1", "salut", "fr", sender,
            replyToId = "r1", storyReplyToId = "s1", forwardedFromId = "f1", forwardedFromConversationId = "fc1",
        )

        val request = harness.queuedRequest()
        assertThat(request.storyReplyToId).isEqualTo("s1")
        assertThat(request.replyToId).isNull()
        assertThat(request.forwardedFromId).isNull()
        assertThat(request.forwardedFromConversationId).isNull()
    }

    @Test
    fun `a text-only send carries no attachment ids and waits for nothing`() = runHarnessTest { harness ->
        val cid = coordinator(harness).sendOptimistic("c1", "salut", "fr", sender)

        val row = harness.outbox.deliverable("message:c1").single { it.cmid == cid }
        assertThat(OutboxDependencyKey.decode(row.dependsOn)).isEmpty()
        assertThat(harness.queuedRequest().attachmentIds).isNull()
        assertThat(harness.cachedMessage(cid).messageType).isEqualTo("text")
    }

    @Test
    fun `each distinct non-blank upload cmid becomes a placeholder id and a dependency`() = runHarnessTest { harness ->
        val attachment = ApiMessageAttachment(id = "u1", fileName = "paste.txt", mimeType = "text/plain")

        val cid = coordinator(harness).sendOptimistic(
            "c1", "", "fr", sender,
            messageType = "file",
            attachmentUploadCmids = listOf("  ", "u1", "u1", "u2"),
            attachments = listOf(attachment),
        )

        val row = harness.outbox.deliverable("message:c1").single { it.cmid == cid }
        assertThat(OutboxDependencyKey.decode(row.dependsOn)).containsExactly("u1", "u2")
        val request = harness.queuedRequest()
        assertThat(request.attachmentIds).containsExactly("u1", "u2").inOrder()
        assertThat(request.messageType).isEqualTo("file")
        assertThat(harness.cachedMessage(cid).attachments).containsExactly(attachment)
    }

    @Test
    fun `the chosen effects are encoded onto the request and surfaced on the bubble`() = runHarnessTest(startMillis = 0L) { harness ->
        val effects = MessageEffects(
            flags = MessageEffectFlags.VIEW_ONCE or MessageEffectFlags.EPHEMERAL,
            ephemeralDuration = 300,
            maxViewOnceCount = 2,
        )

        val cid = coordinator(harness).sendOptimistic("c1", "secret", "fr", sender, effects = effects)

        val request = harness.queuedRequest()
        assertThat(request.effectFlags)
            .isEqualTo((MessageEffectFlags.VIEW_ONCE or MessageEffectFlags.EPHEMERAL).toInt())
        assertThat(request.isViewOnce).isTrue()
        assertThat(request.ephemeralDuration).isEqualTo(300)
        assertThat(request.expiresAt).isNull()
        assertThat(request.maxViewOnceCount).isEqualTo(2)
        val bubble = harness.cachedMessage(cid)
        assertThat(bubble.isViewOnce).isTrue()
        assertThat(bubble.expiresAt).isEqualTo("1970-01-01T00:05:00Z")
    }

    @Test
    fun `the server ACK swaps the local bubble for the authoritative message`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "salut", "fr", sender)
        val server = ApiMessage(
            id = "srv1",
            conversationId = "c1",
            content = "salut",
            createdAt = "2026-06-01T10:00:00Z",
            clientMessageId = cid,
        )

        coordinator.reconcileSent(cid, server)

        assertThat(harness.database.messageDao().find(cid)).isNull()
        val row = harness.database.messageDao().find("srv1")!!
        assertThat(row.sendState).isNull()
        assertThat(row.conversationId).isEqualTo("c1")
        assertThat(row.createdAt).isEqualTo(Instant.parse("2026-06-01T10:00:00Z").toEpochMilli())
        assertThat(harness.cachedMessage("srv1")).isEqualTo(server)
    }

    @Test
    fun `an exhausted outbox flips the bubble to FAILED`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "salut", "fr", sender)

        coordinator.markSendFailed(cid)

        assertThat(harness.cachedSendState(cid)).isEqualTo(LocalSendState.FAILED.name)
    }

    @Test
    fun `retry revives the exhausted outbox row and flips the bubble back to SENDING`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "salut", "fr", sender)
        harness.outbox.markExhausted(cid, "gave up")
        coordinator.markSendFailed(cid)

        coordinator.retrySend(cid)

        assertThat(harness.cachedSendState(cid)).isEqualTo(LocalSendState.SENDING.name)
        val row = harness.outbox.deliverable("message:c1").single()
        assertThat(row.cmid).isEqualTo(cid)
        assertThat(row.stateEnum).isEqualTo(OutboxState.PENDING)
    }

    @Test
    fun `retry re-enqueues from the cached bubble when the outbox row is gone`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic(
            "c1", "secret", "es", sender,
            replyToId = "r1",
            effects = MessageEffects(flags = MessageEffectFlags.VIEW_ONCE),
        )
        harness.outbox.markSucceeded(cid)
        coordinator.markSendFailed(cid)

        coordinator.retrySend(cid)

        val request = harness.queuedRequest()
        assertThat(request.clientMessageId).isEqualTo(cid)
        assertThat(request.content).isEqualTo("secret")
        assertThat(request.originalLanguage).isEqualTo("es")
        assertThat(request.replyToId).isEqualTo("r1")
        assertThat(request.isViewOnce).isTrue()
        assertThat(harness.cachedSendState(cid)).isEqualTo(LocalSendState.SENDING.name)
    }

    @Test
    fun `a forwarded piece travels on the request, and a retry from the bubble keeps ONLY that piece`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic(
            "c1", "", "fr", sender,
            forwardedFromId = "src-msg", forwardedFromConversationId = "src",
            forwardedAttachmentIds = listOf("att-2", " ", "att-2"),
        )

        assertThat(harness.queuedRequest().forwardedAttachmentIds).containsExactly("att-2")

        harness.outbox.markSucceeded(cid)
        coordinator.markSendFailed(cid)
        coordinator.retrySend(cid)

        val retried = harness.queuedRequest()
        assertThat(retried.forwardedFromId).isEqualTo("src-msg")
        assertThat(retried.forwardedAttachmentIds).containsExactly("att-2")
    }

    @Test
    fun `a whole-message forward carries no piece list, so the gateway copies the whole lot`() = runHarnessTest { harness ->
        val cid = coordinator(harness).sendOptimistic("c1", "salut", "fr", sender, forwardedFromId = "src-msg")

        assertThat(harness.queuedRequest().forwardedAttachmentIds).isNull()
        assertThat(harness.cachedMessage(cid).metadata).isNull()
    }

    @Test
    fun `retrying a bubble that is not cached does nothing`() = runHarnessTest { harness ->
        coordinator(harness).retrySend("cid_ghost")

        assertThat(harness.outbox.deliverable("message:c1")).isEmpty()
        assertThat(harness.database.messageDao().find("cid_ghost")).isNull()
    }

    @Test
    fun `a send refused for its location keeps that reason on the failed bubble`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "salut", "fr", sender)

        coordinator.markSendFailed(cid, MediaLocationRefusal.REASON)

        val row = harness.database.messageDao().find(cid)!!
        assertThat(row.sendState).isEqualTo(LocalSendState.FAILED.name)
        assertThat(row.lastError).isEqualTo(MediaLocationRefusal.REASON)
    }

    @Test
    fun `tapping a bubble refused for its location removes it instead of retrying it — no loop`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "salut", "fr", sender)
        harness.outbox.markExhausted(cid, MediaLocationRefusal.REASON)
        coordinator.markSendFailed(cid, MediaLocationRefusal.REASON)

        coordinator.retrySend(cid)

        assertThat(harness.database.messageDao().find(cid)).isNull()
        assertThat(harness.outbox.row(cid)).isNull()
        assertThat(harness.outbox.deliverable("message:c1")).isEmpty()
    }

    @Test
    fun `tapping a bubble whose piece the server refuses removes it instead of retrying it (#26580)`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        listOf(MediaRefusal.REASON, MediaRefusal.TOO_LARGE).forEach { reason ->
            val cid = coordinator.sendOptimistic("c1", "salut", "fr", sender)
            harness.outbox.markExhausted(cid, reason)
            coordinator.markSendFailed(cid, reason)
            assertThat(harness.database.messageDao().find(cid)!!.lastError).isEqualTo(reason)

            coordinator.retrySend(cid)

            assertThat(harness.database.messageDao().find(cid)).isNull()
            assertThat(harness.outbox.row(cid)).isNull()
        }
    }

    @Test
    fun `a Kernel piece cut on its way says so on its bubble, and tapping it sends it again`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "salut", "fr", sender)
        harness.outbox.markExhausted(cid, MediaOnlineOnly.REASON)
        coordinator.markSendFailed(cid, MediaOnlineOnly.REASON)

        assertThat(harness.database.messageDao().find(cid)!!.lastError).isEqualTo(MediaOnlineOnly.REASON)
        coordinator.retrySend(cid)

        val row = harness.database.messageDao().find(cid)!!
        assertThat(row.sendState).isEqualTo(LocalSendState.SENDING.name)
        assertThat(harness.outbox.deliverable("message:c1").map { it.cmid }).containsExactly(cid)

        coordinator.markSendFailed(cid, "Refused: HTTP 403")
        assertThat(harness.database.messageDao().find(cid)!!.lastError).isNull()
    }

    @Test
    fun `a Kernel piece the server never took says so on its bubble, and tapping it sends it again (#26580)`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "salut", "fr", sender)
        harness.outbox.markExhausted(cid, MediaServerUnavailable.REASON)
        coordinator.markSendFailed(cid, MediaServerUnavailable.REASON)

        assertThat(harness.database.messageDao().find(cid)!!.lastError).isEqualTo(MediaServerUnavailable.REASON)
        coordinator.retrySend(cid)

        assertThat(harness.cachedSendState(cid)).isEqualTo(LocalSendState.SENDING.name)
        assertThat(harness.outbox.deliverable("message:c1").map { it.cmid }).containsExactly(cid)
    }

    @Test
    fun `a send whose media was lost on the device keeps that reason, and tapping it removes it — no loop`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "salut", "fr", sender)
        harness.outbox.markExhausted(cid, MediaLoss.REASON)
        coordinator.markSendFailed(cid, MediaLoss.REASON)

        assertThat(harness.database.messageDao().find(cid)!!.lastError).isEqualTo(MediaLoss.REASON)
        coordinator.retrySend(cid)

        assertThat(harness.database.messageDao().find(cid)).isNull()
        assertThat(harness.outbox.row(cid)).isNull()
    }

    @Test
    fun `#16053 a send refused for its attachment right keeps that reason on the failed bubble`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "salut", "fr", sender)

        coordinator.markSendFailed(cid, ATTACHMENT_RIGHT_REASON)

        val row = harness.database.messageDao().find(cid)!!
        assertThat(row.sendState).isEqualTo(LocalSendState.FAILED.name)
        assertThat(row.lastError).isEqualTo(ATTACHMENT_RIGHT_REASON)
    }

    @Test
    fun `#16053 a bubble refused for its attachment right is retried by hand, never dropped - the right may come`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "salut", "fr", sender)
        harness.outbox.markExhausted(cid, ATTACHMENT_RIGHT_REASON)
        coordinator.markSendFailed(cid, ATTACHMENT_RIGHT_REASON)

        coordinator.retrySend(cid)

        assertThat(harness.cachedSendState(cid)).isEqualTo(LocalSendState.SENDING.name)
        assertThat(harness.outbox.deliverable("message:c1").single().cmid).isEqualTo(cid)
    }

    private class RecordingPreviews : PendingMediaPreviewing {
        val released = mutableListOf<List<ApiMessageAttachment>>()
        override suspend fun keep(cmid: String, thumbnailPath: String?, effects: MessageEffects): String? = null
        override suspend fun render(cmid: String, item: MediaUploadItem, effects: MessageEffects): PendingMediaPreview? = null
        override suspend fun release(attachments: List<ApiMessageAttachment>) {
            released += attachments
        }
    }

    private val previewed = ApiMessageAttachment(
        id = "cmid_up",
        mimeType = "image/jpeg",
        thumbnailUrl = "file:///cache/pending-previews/cmid_up.jpg",
    )

    @Test
    fun `the server ACK releases the local previews of the bubble it replaces`() = runHarnessTest { harness ->
        val previews = RecordingPreviews()
        val coordinator = MessageSendCoordinator(harness.database, harness.database.messageDao(), harness.outbox, harness.clock, previews = previews)
        val cid = coordinator.sendOptimistic("c1", "", "fr", sender, messageType = "image", attachmentUploadCmids = listOf("cmid_up"), attachments = listOf(previewed))

        coordinator.reconcileSent(cid, ApiMessage(id = "srv1", conversationId = "c1", createdAt = "2026-06-01T10:00:00Z", clientMessageId = cid))

        assertThat(previews.released).containsExactly(listOf(previewed))
    }

    @Test
    fun `cancelling a pending send releases its previews with its bubble`() = runHarnessTest { harness ->
        val previews = RecordingPreviews()
        val coordinator = MessageSendCoordinator(harness.database, harness.database.messageDao(), harness.outbox, harness.clock, previews = previews)
        val cid = coordinator.sendOptimistic("c1", "", "fr", sender, messageType = "image", attachmentUploadCmids = listOf("cmid_up"), attachments = listOf(previewed))

        coordinator.cancelPendingSend(cid)

        assertThat(harness.database.messageDao().find(cid)).isNull()
        assertThat(previews.released).containsExactly(listOf(previewed))
    }

    @Test
    fun `clearing a failed send releases its previews with its bubble`() = runHarnessTest { harness ->
        val previews = RecordingPreviews()
        val coordinator = MessageSendCoordinator(harness.database, harness.database.messageDao(), harness.outbox, harness.clock, previews = previews)
        val cid = coordinator.sendOptimistic("c1", "", "fr", sender, messageType = "image", attachmentUploadCmids = listOf("cmid_up"), attachments = listOf(previewed))
        coordinator.markSendFailed(cid)

        coordinator.clearSendMessageRow(cid)

        assertThat(previews.released).containsExactly(listOf(previewed))
    }

    @Test
    fun `a bubble removed because its media was lost releases its previews`() = runHarnessTest { harness ->
        val previews = RecordingPreviews()
        val coordinator = MessageSendCoordinator(harness.database, harness.database.messageDao(), harness.outbox, harness.clock, previews = previews)
        val cid = coordinator.sendOptimistic("c1", "", "fr", sender, messageType = "image", attachmentUploadCmids = listOf("cmid_up"), attachments = listOf(previewed))
        harness.outbox.markExhausted(cid, MediaLoss.REASON)
        coordinator.markSendFailed(cid, MediaLoss.REASON)

        coordinator.retrySend(cid)

        assertThat(previews.released).containsExactly(listOf(previewed))
    }

    @Test
    fun `#16168 retrying a photo bubble whose message row is gone never posts it without its piece`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "", "fr", sender, messageType = "image", attachmentUploadCmids = listOf("cmid_up"), attachments = listOf(previewed))
        harness.outbox.markSucceeded(cid)
        coordinator.markSendFailed(cid)

        coordinator.retrySend(cid)

        val posted = harness.outbox.deliverable("message:c1").filter { it.cmid == cid }
        assertThat(posted.filter { MeeshyApi.json.decodeFromString<SendMessageRequest>(it.payload).attachmentIds == null }).isEmpty()
    }

    @Test
    fun `#16168 retrying a photo bubble whose upload survived re-arms the upload first and sends the message behind it`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "", "fr", sender, messageType = "image", attachmentUploadCmids = listOf("cmid_up"), attachments = listOf(previewed))
        harness.outbox.markSucceeded(cid)
        harness.outbox.enqueue(
            me.meeshy.sdk.outbox.OutboxMutation(
                kind = OutboxKind.UPLOAD_MEDIA,
                lane = OutboxLanes.MEDIA,
                targetId = "up_1",
                payload = """{"conversationId":"c1","messageCid":"$cid"}""",
                cmid = "up_1",
            ),
        )
        harness.outbox.markExhausted("up_1", "timeout")
        coordinator.markSendFailed(cid)

        coordinator.retrySend(cid)

        val message = harness.outbox.deliverable("message:c1").single { it.cmid == cid }
        assertThat(OutboxDependencyKey.decode(message.dependsOn)).containsExactly("up_1")
        assertThat(MeeshyApi.json.decodeFromString<SendMessageRequest>(message.payload).attachmentIds).containsExactly("up_1")
        assertThat(harness.outbox.row("up_1")!!.stateEnum).isEqualTo(OutboxState.PENDING)
        assertThat(harness.cachedSendState(cid)).isEqualTo(LocalSendState.SENDING.name)
    }

    @Test
    fun `#16168 a photo bubble whose piece is nowhere says its media is lost, then a second tap removes it - never posted empty`() = runHarnessTest { harness ->
        val coordinator = coordinator(harness)
        val cid = coordinator.sendOptimistic("c1", "", "fr", sender, messageType = "image", attachmentUploadCmids = listOf("cmid_up"), attachments = listOf(previewed))
        harness.outbox.markSucceeded(cid)
        coordinator.markSendFailed(cid)

        coordinator.retrySend(cid)

        assertThat(harness.outbox.row(cid)).isNull()
        assertThat(harness.database.messageDao().find(cid)!!.lastError).isEqualTo(MediaLoss.REASON)
        assertThat(harness.cachedSendState(cid)).isEqualTo(LocalSendState.FAILED.name)

        coordinator.retrySend(cid)

        assertThat(harness.database.messageDao().find(cid)).isNull()
    }

    @Test
    fun `the bubble is on screen and its send row absent while the heavy write runs`() = runHarnessTest { harness ->
        val seen = mutableListOf<Pair<Boolean, Boolean>>()
        val cid = OutboxIds.cid()

        coordinator(harness).sendOptimistic(
            "c1", "", "fr", sender, clientMessageId = cid,
            beforeQueueing = {
                seen += (harness.database.messageDao().find(cid) != null) to harness.outbox.deliverable("message:c1").isNotEmpty()
            },
        )

        assertThat(seen).containsExactly(true to false)
        assertThat(harness.outbox.deliverable("message:c1").map { it.cmid }).containsExactly(cid)
    }

    @Test
    fun `a failing heavy write leaves the bubble failed and retryable, with no send row`() = runHarnessTest { harness ->
        val cid = OutboxIds.cid()

        coordinator(harness).sendOptimistic(
            "c1", "", "fr", sender, clientMessageId = cid,
            beforeQueueing = { throw IllegalStateException("disque plein") },
        )

        assertThat(harness.database.messageDao().find(cid)!!.sendState).isEqualTo(LocalSendState.FAILED.name)
        assertThat(harness.outbox.deliverable("message:c1")).isEmpty()
    }
}

private const val ATTACHMENT_RIGHT_REASON = "Refused: HTTP 403 ATTACHMENT_RIGHT_NOT_PERMITTED"
