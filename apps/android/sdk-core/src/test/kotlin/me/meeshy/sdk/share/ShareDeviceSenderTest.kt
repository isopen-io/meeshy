package me.meeshy.sdk.share

import com.google.common.truth.Truth.assertThat
import io.mockk.Called
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.attachment.E2eeAttachmentCipher
import me.meeshy.core.e2ee.attachment.E2eeAttachmentSecret
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.e2ee.libsignal.EndToEndContentSending
import me.meeshy.sdk.e2ee.libsignal.EndToEndDraft
import me.meeshy.sdk.e2ee.piece.EndToEndPieceSealing
import me.meeshy.sdk.e2ee.piece.EndToEndPieceStore
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.media.OutgoingMediaSanitizer
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.share.OutgoingShare
import me.meeshy.sdk.model.share.ShareDeviceCopy
import me.meeshy.sdk.model.share.ShareFailure
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** #26305 — la copie d'un contenu chiffré se fait sur l'appareil, sous le régime de la destination. */
class ShareDeviceSenderTest {
    @get:Rule val folder = TemporaryFolder()

    private val me = MeeshyUser(id = "me", username = "atabeth", systemLanguage = "fr")
    private val clear = "La photo en clair. ".repeat(60).toByteArray()
    private val sealedPhoto = E2eeAttachmentCipher.seal(clear)
    private val blobId = "0123456789abcdef01234567"
    private val pieces: File by lazy { File(folder.root, "pieces").apply { mkdirs() } }

    private class Sent(val conversationId: String, val peer: String, val draft: EndToEndDraft, val effects: MessageEffects, val clientId: String?)

    private inner class Rig(online: Boolean = true, peers: List<String> = listOf("me", "u2"), type: String = "direct", val refuseBlobs: Boolean = false) {
        val store = EndToEndPieceStore(pieces, "test.pieces", { "https://gate.test/api/v1" }, { throw IOException("offline") })
        val messages = mockk<MessageRepository>(relaxed = true)
        val uploads = mockk<MediaUploadQueue>()
        val conversations = mockk<ConversationRepository>()
        val sanitizer = mockk<OutgoingMediaSanitizer>()
        val queued = mutableListOf<Pair<String, ByteArray>>()
        val blobs = mutableListOf<ByteArray>()
        val sent = mutableListOf<Sent>()

        init {
            coEvery { conversations.cachedById(any()) } returns
                ApiConversation(id = "c2", type = type, encryptionMode = "e2ee", participants = peers.map { ApiParticipant(id = "p-$it", userId = it) })
            coEvery { conversations.getById(any()) } returns NetworkResult.Failure(ApiError("offline"))
            coEvery { uploads.enqueue(any(), any(), any(), any(), any()) } coAnswers {
                val item = firstArg<MediaUploadItem>()
                val bytes = item.source.open().use { it.readBytes() }
                queued += arg<String>(2) to bytes
                "cmid_${queued.size}"
            }
            coEvery { uploads.cancel(any()) } returns Unit
            coEvery { sanitizer.sanitize(any()) } answers { NetworkResult.Success(firstArg()) }
            coEvery { sanitizer.release(any(), any()) } returns Unit
        }

        val sender = ShareDeviceSender(
            conversations = conversations,
            messages = messages,
            uploads = uploads,
            opened = store,
            originals = { id -> if (id == "served") clear.inputStream() else throw FileNotFoundException(id) },
            sealing = EndToEndPieceSealing(
                File(folder.root, "outgoing"),
                { blob, _ -> if (refuseBlobs) throw IOException("refused") else "0123456789abcdef0123456${blobs.size}".also { blobs += blob.readBytes() } },
                Dispatchers.Unconfined,
            ),
            contents = EndToEndContentSending { conversationId, peer, draft, _, effects, clientId ->
                sent += Sent(conversationId, peer, draft, effects, clientId)
                clientId ?: "cid_new"
            },
            sanitizer = sanitizer,
            network = InMemoryNetworkMonitor(initialOnline = online),
            fallback = { "Pièce jointe chiffrée" },
        )

        /** Une photo que le coffre a authentifiée ; [kept] : son blob est sur l'appareil. */
        fun openedPhoto(kept: Boolean = true, secret: E2eeAttachmentSecret = sealedPhoto.secret): ApiMessageAttachment {
            val address = requireNotNull(store.addressOf(blobId, "image/jpeg", "plage.jpg", secret))
            if (kept) File(pieces, address.substringAfterLast('/')).writeBytes(sealedPhoto.blob)
            return ApiMessageAttachment(
                id = blobId, originalName = "plage.jpg", mimeType = "image/jpeg", fileSize = clear.size, fileUrl = address,
                width = 800, height = 600, isEncrypted = false, openedOnDevice = true,
            )
        }
    }

    private fun opened(vararg pieces: ApiMessageAttachment, text: String = "regarde", place: SharedPlace? = null) = ApiMessage(
        id = "m1", conversationId = "c1", senderId = "u9", content = text, originalLanguage = "fr", isEncrypted = false,
        encryptionMode = "e2ee", attachments = pieces.toList(), location = place,
    )

    private fun share(source: ApiMessage, flags: Long = 0L, duration: Int? = null) = OutgoingShare(
        content = source.content, originalLanguage = source.originalLanguage, forwardedFromId = source.id, forwardedFromConversationId = "c1",
        effectFlags = flags, ephemeralDuration = duration, deviceCopy = ShareDeviceCopy(source),
    )

    // ── vers une conversation que le serveur lit ──

    @Test
    fun `an opened photo is queued as a new upload and the copy names its source, never the gateway copy`() = runTest {
        val r = Rig()

        assertThat(r.sender.copy(share(opened(r.openedPhoto())), "c2", me)).isNull()

        assertThat(r.queued.single().first).isEqualTo("c2")
        assertThat(r.queued.single().second).isEqualTo(clear)
        coVerify(exactly = 1) {
            r.messages.sendOptimistic(
                conversationId = "c2", content = "regarde", originalLanguage = "fr", sender = me, forwardedFromId = "m1",
                forwardedFromConversationId = "c1", messageType = "image", attachmentUploadCmids = listOf("cmid_1"),
                attachments = match { bubble -> bubble.single().let { it.id == "cmid_1" && it.fileUrl == null && it.width == 800 } },
            )
        }
        assertThat(r.sent).isEmpty()
    }

    @Test
    fun `no clear octet is written to the disk while copying`() = runTest {
        val r = Rig()

        r.sender.copy(share(opened(r.openedPhoto())), "c2", me)

        val onDisk = folder.root.walkTopDown().filter { it.isFile }.map { String(it.readBytes(), Charsets.ISO_8859_1) }.toList()
        assertThat(onDisk).isNotEmpty()
        assertThat(onDisk.none { "photo en clair" in it }).isTrue()
    }

    @Test
    fun `a piece whose blob cannot be read again sends nothing and takes back what was queued`() = runTest {
        val r = Rig(online = false)
        val missing = r.openedPhoto(kept = false, secret = E2eeAttachmentCipher.seal("autre".toByteArray()).secret)

        assertThat(r.sender.copy(share(opened(r.openedPhoto(), missing)), "c2", me)).isEqualTo(ShareFailure.UNREACHABLE)

        coVerify(exactly = 1) { r.uploads.cancel("cmid_1") }
        coVerify { r.messages wasNot Called }
    }

    @Test
    fun `a piece this device never authenticated is not copied, even under an opened message`() = runTest {
        val r = Rig()
        val planted = ApiMessageAttachment(id = blobId, mimeType = "image/jpeg", fileUrl = "https://evil.test/x.jpg", openedOnDevice = true)

        assertThat(r.sender.copy(share(opened(planted)), "c2", me)).isEqualTo(ShareFailure.SEALED_SOURCE)
        assertThat(r.sender.seal(share(opened(planted)), "c2", me)).isEqualTo(ShareFailure.SEALED_SOURCE)

        assertThat(r.queued).isEmpty()
        assertThat(r.blobs).isEmpty()
    }

    // ── vers une conversation chiffrée de bout en bout ──

    @Test
    fun `towards an end to end direct the piece is sealed again under a new key and nothing leaves in clear`() = runTest {
        val r = Rig()

        assertThat(r.sender.seal(share(opened(r.openedPhoto()), MessageEffectFlags.EPHEMERAL, 60), "c2", me, "cid_x")).isNull()

        val sent = r.sent.single()
        val pointer = sent.draft.attachments.single()
        assertThat(listOf(sent.conversationId, sent.peer, sent.clientId)).containsExactly("c2", "u2", "cid_x").inOrder()
        assertThat(sent.effects).isEqualTo(MessageEffects(flags = MessageEffectFlags.EPHEMERAL, ephemeralDuration = 60))
        assertThat(sent.draft.text).isEqualTo("regarde")
        assertThat(sent.draft.fallback).isEqualTo("Pièce jointe chiffrée")
        assertThat(sent.draft.mayTurnReadable).isFalse()
        assertThat(pointer.fileName).isEqualTo("plage.jpg")
        assertThat(pointer.secret).isNotEqualTo(sealedPhoto.secret)
        assertThat(E2eeAttachmentCipher.open(r.blobs.single(), requireNotNull(pointer.secret))).isEqualTo(clear)
        assertThat(r.queued).isEmpty()
        coVerify { r.messages wasNot Called }
    }

    @Test
    fun `a message the server reads is sealed from its served original, and its place travels inside`() = runTest {
        val r = Rig()
        val place = SharedPlace(48.85, 2.35, "Paris")
        val source = opened(ApiMessageAttachment(id = "served", mimeType = "image/jpeg", originalName = "a.jpg"), place = place).copy(encryptionMode = null)

        assertThat(r.sender.seal(share(source), "c2", me)).isNull()

        assertThat(E2eeAttachmentCipher.open(r.blobs.single(), requireNotNull(r.sent.single().draft.attachments.single().secret))).isEqualTo(clear)
        assertThat(r.sent.single().draft.place?.name).isEqualTo("Paris")
    }

    @Test
    fun `a group, or a peer this device cannot name, is refused before any blob leaves`() = runTest {
        val group = Rig(type = "group")
        assertThat(group.sender.seal(share(opened(group.openedPhoto())), "c2", me)).isEqualTo(ShareFailure.SEALED_DESTINATION)
        assertThat(group.blobs).isEmpty()

        val alone = Rig(peers = listOf("me"))
        assertThat(alone.sender.seal(share(opened(alone.openedPhoto())), "c2", me)).isEqualTo(ShareFailure.SEALED_DESTINATION)
        assertThat(alone.blobs).isEmpty()
    }

    @Test
    fun `offline a text waits in the sealed queue, a piece says it cannot leave`() = runTest {
        val r = Rig(online = false)

        assertThat(r.sender.seal(share(opened(text = "seul")), "c2", me)).isNull()
        assertThat(r.sender.seal(share(opened(r.openedPhoto())), "c2", me)).isEqualTo(ShareFailure.UNREACHABLE)

        assertThat(r.sent.map { it.draft.text }).containsExactly("seul")
    }

    @Test
    fun `a blob the gateway refuses sends nothing, and never falls back to clear`() = runTest {
        val r = Rig(refuseBlobs = true)

        assertThat(r.sender.seal(share(opened(r.openedPhoto())), "c2", me)).isEqualTo(ShareFailure.GENERIC)

        assertThat(r.sent).isEmpty()
        assertThat(r.queued).isEmpty()
        coVerify { r.messages wasNot Called }
    }

    @Test
    fun `files received from another app are cleaned, then sealed in one message`() = runTest {
        val r = Rig()
        val file = folder.newFile("a.pdf").apply { writeBytes(clear) }

        assertThat(r.sender.sealIncoming("voici", listOf(MediaUploadItem.onDisk(file, "a.pdf", "application/pdf")), "c2", me)).isNull()

        assertThat(r.sent.single().draft.text).isEqualTo("voici")
        assertThat(r.sent.single().draft.attachments.single().fileName).isEqualTo("a.pdf")
        coVerify(exactly = 1) { r.sanitizer.sanitize(any()) }
        assertThat(r.sender.sealIncoming(" ", emptyList(), "c2", me)).isEqualTo(ShareFailure.NOTHING_TO_SEND)
    }
}
