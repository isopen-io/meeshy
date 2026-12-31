package me.meeshy.app.chat

import android.net.Uri
import androidx.work.WorkManager
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.justRun
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.chat.InMemoryConversationDraftStore
import me.meeshy.sdk.composer.AttachmentIngesting
import me.meeshy.sdk.composer.AttachmentSourceInfo
import me.meeshy.sdk.composer.AttachmentThumbnail
import me.meeshy.sdk.composer.IngestedFile
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.lang.LanguageIdentification
import me.meeshy.sdk.lang.LanguageIdentifying
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.media.PendingMediaPreview
import me.meeshy.sdk.media.PendingMediaPreviewing
import me.meeshy.sdk.mention.MentionSearch
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.AudioKind
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.media.UploadProvenance
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.isProtected
import me.meeshy.sdk.session.InMemoryAnonymousSessionStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ChatComposerTrayTest {

    private companion object {
        const val BEFORE_QUEUEING_INDEX = 19
    }

    private val me = MeeshyUser(id = "me", username = "atabeth", systemLanguage = "fr")

    private class Ingestor : AttachmentIngesting {
        var gate: CompletableDeferred<Unit> = CompletableDeferred<Unit>().apply { complete(Unit) }
        var thumbnail: AttachmentThumbnail? = null
        var describedMime = "image/jpeg"
        override suspend fun describe(uri: Uri) = AttachmentSourceInfo("x", describedMime, 1L)
        var ingestsUris = false
        override suspend fun ingest(uri: Uri, id: String, info: AttachmentSourceInfo): IngestedFile? =
            IngestedFile("/work/$id", 1L, thumbnail).takeIf { ingestsUris }
        override suspend fun ingestBytes(bytes: ByteArray, id: String, fileName: String?, mimeType: String): IngestedFile? {
            gate.await()
            return IngestedFile("/work/$id", bytes.size.toLong(), thumbnail)
        }
        override suspend fun readBytes(path: String): ByteArray? = "bytes-of-$path".toByteArray()
        override suspend fun uploadItem(path: String, fileName: String, mimeType: String): MediaUploadItem? =
            MediaUploadItem(bytes = "bytes-of-$path".toByteArray(), fileName = fileName, mimeType = mimeType)
        override suspend fun delete(paths: Collection<String>) = Unit
    }

    private class Previews(private val events: MutableList<String>) : PendingMediaPreviewing {
        val kept = mutableListOf<Triple<String, String?, MessageEffects>>()
        override suspend fun keep(cmid: String, thumbnailPath: String?, effects: MessageEffects): String? {
            kept += Triple(cmid, thumbnailPath, effects)
            return thumbnailPath?.let { "file:///previews/$cmid.jpg" }
        }
        override suspend fun render(cmid: String, item: MediaUploadItem, effects: MessageEffects): PendingMediaPreview? = null
        val playable = mutableListOf<Triple<String, String, MessageEffects>>()
        override suspend fun keepPlayable(cmid: String, item: MediaUploadItem, effects: MessageEffects): String? {
            playable += Triple(cmid, item.mimeType, effects)
            return "file:///previews/$cmid.voice.m4a".takeIf { item.mimeType.startsWith("audio/") }
        }
        override suspend fun keepSharp(cmid: String, item: MediaUploadItem, effects: MessageEffects) {
            events += "sharp:$cmid"
        }
        override suspend fun release(attachments: List<ApiMessageAttachment>) = Unit
    }

    private class Host(scope: kotlinx.coroutines.CoroutineScope) : ChatControllerHost {
        override val scope = scope
        override val conversationId = "c1"
        override val uiState: StateFlow<ChatUiState> = MutableStateFlow(ChatUiState(conversationId = "c1"))
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(emptyList())
        override fun reportError(message: String?) = Unit
    }

    private class Rig(
        val composer: ChatComposerController,
        val tray: ComposerTrayController,
        val ingestor: Ingestor,
        val repo: MessageRepository,
        val uploads: MediaUploadQueue,
        val flow: MutableStateFlow<ChatUiState>,
        val previews: Previews,
        val events: MutableList<String>,
    )

    private fun TestScope.rig(
        open: Boolean = true,
        identifier: LanguageIdentifying = LanguageIdentifying.Unavailable,
        events: MutableList<String> = mutableListOf(),
    ): Rig {
        val flow = MutableStateFlow(ChatUiState(conversationId = "c1"))
        val repo = mockk<MessageRepository>(relaxed = true)
        coEvery { repo.sendOptimistic(any(), any(), any(), any(), any(), origin = any()) } returns "cmid_1"
        coEvery {
            repo.sendOptimistic(
                any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(),
                origin = any(), beforeQueueing = any(),
            )
        } coAnswers {
            events += "bubble"
            arg<suspend () -> Unit>(BEFORE_QUEUEING_INDEX).invoke()
            "cid_1"
        }
        val session = mockk<SessionRepository>()
        every { session.currentUser } returns MutableStateFlow(me)
        val socket = mockk<MessageSocketManager>()
        justRun { socket.emitTypingStart(any()) }
        justRun { socket.emitTypingStop(any()) }
        val uploads = mockk<MediaUploadQueue>(relaxed = true)
        var count = 0
        coEvery { uploads.enqueueAs(any(), any(), any(), any(), any(), any()) } coAnswers { events += "seal:${firstArg<String>()}" }
        val ingestor = Ingestor().also { if (!open) it.gate = CompletableDeferred() }
        val tray = ComposerTrayController(RuntimeEnvironment.getApplication(), ingestor)
        val previews = Previews(events)
        tray.attach(Host(this))
        val composer = ChatComposerController(
            scope = screenScope(),
            state = ChatStateAccess(flow),
            conversationId = "c1",
            messages = MutableStateFlow(emptyList()),
            messageRepository = repo,
            sessionRepository = session,
            draftStore = InMemoryConversationDraftStore(emptyMap()),
            mediaUploadQueue = uploads,
            mentionSearch = mockk<MentionSearch>(relaxed = true),
            anonymousSessionStore = InMemoryAnonymousSessionStore(null),
            messageSocketManager = socket,
            workManager = mockk<WorkManager>(relaxed = true),
            clock = object : CacheClock {
                override fun nowMillis(): Long = 1_700_000_000_000L
            },
            pendingTray = { tray },
            pendingPreviews = previews,
            languageIdentifier = identifier,
            newUploadCmid = { "upload-${count++}" },
        )
        return Rig(composer, tray, ingestor, repo, uploads, flow, previews, events)
    }

    @Test
    fun `picking sends nothing until the send button`() = runTest {
        val r = rig()

        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        r.tray.stageBytes(byteArrayOf(2), "b.jpg", "image/jpeg")
        advanceUntilIdle()

        coVerify(exactly = 0) { r.uploads.enqueueAs(any(), any(), any(), any(), any(), any()) }
        coVerify(exactly = 0) { r.repo.sendOptimistic(any(), any(), any(), any(), any(), origin = any(), clientMessageId = any(), beforeQueueing = any()) }
        assertThat(r.tray.state.value.items).hasSize(2)
    }

    @Test
    fun `send consumes the tray into one message carrying every piece and the draft`() = runTest {
        val r = rig()
        r.composer.onDraftChange("regardez")
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        r.tray.stageBytes(byteArrayOf(2), "b.jpg", "image/jpeg")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        val items = mutableListOf<MediaUploadItem>()
        coVerify(exactly = 2) { r.uploads.enqueueAs(any(), capture(items), any(), any(), any(), any()) }
        assertThat(items.map { it.fileName }).containsExactly("a.jpg", "b.jpg").inOrder()
        val attachments = slot<List<ApiMessageAttachment>>()
        coVerify(exactly = 1) {
            r.repo.sendOptimistic(
                conversationId = "c1",
                content = "regardez",
                originalLanguage = any(),
                sender = me,
                replyToId = any(),
                effects = any(),
                messageType = "image",
                attachmentUploadCmids = listOf("upload-0", "upload-1"),
                attachments = capture(attachments), origin = any(), clientMessageId = any(), beforeQueueing = any(),
            )
        }
        assertThat(attachments.captured.map { it.id }).containsExactly("upload-0", "upload-1").inOrder()
        assertThat(r.tray.state.value.items).isEmpty()
    }

    @Test
    fun `a staged voice note leaves with its duration so the optimistic bubble shows it`() = runTest {
        val r = rig()
        r.ingestor.thumbnail = AttachmentThumbnail(durationMs = 4_200L)
        r.tray.stageBytes(byteArrayOf(1, 2), "voice_1.m4a", "audio/mp4")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        val attachments = slot<List<ApiMessageAttachment>>()
        coVerify(exactly = 1) {
            r.repo.sendOptimistic(
                conversationId = "c1",
                content = any(),
                originalLanguage = any(),
                sender = me,
                replyToId = any(),
                effects = any(),
                messageType = "audio",
                attachmentUploadCmids = any(),
                attachments = capture(attachments), origin = any(), clientMessageId = any(), beforeQueueing = any(),
            )
        }
        assertThat(attachments.captured.single().duration).isEqualTo(4_200)
    }

    @Test
    fun `the bubble is posted before any photo is prepared at full size, which waits for every piece to be sealed`() = runTest {
        val r = rig()
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        r.tray.stageBytes(byteArrayOf(2), "b.jpg", "image/jpeg")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        assertThat(r.events).containsExactly("bubble", "seal:upload-0", "seal:upload-1", "sharp:upload-0", "sharp:upload-1").inOrder()
    }

    @Test
    fun `a piece held in memory leaves without any preview in the clear`() = runTest {
        val r = rig()
        r.tray.beginHeld("k1", "photo.jpg", "image/jpeg", thumbnail = null)
        r.tray.completeHeld("k1", byteArrayOf(1, 2, 3))

        r.composer.send()
        advanceUntilIdle()

        coVerify(exactly = 1) { r.uploads.enqueueAs("upload-0", match { it.memoryOnly }, any(), any(), any(), any()) }
        assertThat(r.previews.kept).isEmpty()
        assertThat(r.previews.playable).isEmpty()
        assertThat(r.tray.state.value.items).isEmpty()
    }

    @Test
    fun `a send that is cancelled while sealing erases what the piece held in memory`() = runTest {
        val r = rig()
        coEvery { r.uploads.enqueueAs(any(), any(), any(), any(), any(), any()) } throws CancellationException("screen left")
        val clear = byteArrayOf(1, 2, 3)
        r.tray.beginHeld("k1", "photo.jpg", "image/jpeg", thumbnail = null)
        r.tray.completeHeld("k1", clear)

        r.composer.send()
        advanceUntilIdle()

        assertThat(clear).isEqualTo(byteArrayOf(0, 0, 0))
    }

    @Test
    fun `a staged photo leaves with its dimensions`() = runTest {
        val r = rig()
        r.ingestor.thumbnail = AttachmentThumbnail(width = 1024, height = 768)
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        val attachments = slot<List<ApiMessageAttachment>>()
        coVerify(exactly = 1) {
            r.repo.sendOptimistic(
                conversationId = "c1",
                content = any(),
                originalLanguage = any(),
                sender = me,
                replyToId = any(),
                effects = any(),
                messageType = "image",
                attachmentUploadCmids = any(),
                attachments = capture(attachments), origin = any(), clientMessageId = any(), beforeQueueing = any(),
            )
        }
        assertThat(attachments.captured.single().width).isEqualTo(1024)
        assertThat(attachments.captured.single().height).isEqualTo(768)
    }

    @Test
    fun `a tray without any text still sends`() = runTest {
        val r = rig()
        r.tray.stageBytes(byteArrayOf(1), "a.pdf", "application/pdf")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        coVerify(exactly = 1) {
            r.repo.sendOptimistic(
                conversationId = "c1",
                content = "",
                originalLanguage = any(),
                sender = me,
                replyToId = any(),
                effects = any(),
                messageType = "file",
                attachmentUploadCmids = listOf("upload-0"),
                attachments = any(), origin = any(), clientMessageId = any(), beforeQueueing = any(),
            )
        }
    }

    @Test
    fun `mixed pieces travel as a generic file message`() = runTest {
        val r = rig()
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        r.tray.stageBytes(byteArrayOf(2), "b.pdf", "application/pdf")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        coVerify(exactly = 1) {
            r.repo.sendOptimistic(
                conversationId = "c1",
                content = any(),
                originalLanguage = any(),
                sender = me,
                replyToId = any(),
                effects = any(),
                messageType = "file",
                attachmentUploadCmids = any(),
                attachments = any(), origin = any(), clientMessageId = any(), beforeQueueing = any(),
            )
        }
    }

    @Test
    fun `send waits while a piece is still preparing`() = runTest {
        val r = rig(open = false)
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        coVerify(exactly = 0) { r.uploads.enqueueAs(any(), any(), any(), any(), any(), any()) }
        assertThat(r.tray.state.value.items).hasSize(1)

        r.ingestor.gate.complete(Unit)
        advanceUntilIdle()
        r.composer.send()
        advanceUntilIdle()

        coVerify(exactly = 1) { r.uploads.enqueueAs(any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `an empty composer with an empty tray sends nothing`() = runTest {
        val r = rig()

        r.composer.send()
        advanceUntilIdle()

        coVerify(exactly = 0) { r.repo.sendOptimistic(any(), any(), any(), any(), any(), origin = any(), clientMessageId = any(), beforeQueueing = any()) }
    }

    private fun Rig.sentAttachments(): List<ApiMessageAttachment> {
        val attachments = slot<List<ApiMessageAttachment>>()
        coVerify(exactly = 1) {
            repo.sendOptimistic(
                conversationId = "c1",
                content = any(),
                originalLanguage = any(),
                sender = me,
                replyToId = any(),
                effects = any(),
                messageType = any(),
                attachmentUploadCmids = any(),
                attachments = capture(attachments), origin = any(), clientMessageId = any(), beforeQueueing = any(),
            )
        }
        return attachments.captured
    }

    @Test
    fun `a staged photo leaves with its local preview so the pending bubble paints it without the network`() = runTest {
        val r = rig()
        r.ingestor.thumbnail = AttachmentThumbnail(thumbnailPath = "/work/a.thumb.jpg", width = 1024, height = 768)
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        val sent = r.sentAttachments().single()
        assertThat(sent.thumbnailUrl).isEqualTo("file:///previews/upload-0.jpg")
        assertThat(sent.fileUrl).isNull()
        assertThat(r.previews.kept.single().first).isEqualTo("upload-0")
        assertThat(r.previews.kept.single().second).isEqualTo("/work/a.thumb.jpg")
    }

    @Test
    fun `a staged video leaves with its first frame, its duration and an open declaration so its poster is painted`() = runTest {
        val r = rig()
        r.ingestor.thumbnail = AttachmentThumbnail(thumbnailPath = "/work/v.thumb.jpg", width = 1920, height = 1080, durationMs = 12_000L)
        r.tray.stageBytes(byteArrayOf(1), "v.mp4", "video/mp4")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        val sent = r.sentAttachments().single()
        assertThat(sent.thumbnailUrl).isEqualTo("file:///previews/upload-0.jpg")
        assertThat(sent.duration).isEqualTo(12_000)
        assertThat(sent.isProtected).isFalse()
    }

    @Test
    fun `the preview is asked under the effects armed at send so a view-once piece keeps none`() = runTest {
        val r = rig()
        r.ingestor.thumbnail = AttachmentThumbnail(thumbnailPath = "/work/a.thumb.jpg")
        r.composer.toggleEffect(MessageEffectFlags.VIEW_ONCE)
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        assertThat(r.previews.kept.single().third.has(MessageEffectFlags.VIEW_ONCE)).isTrue()
        assertThat(r.sentAttachments().single().isProtected).isTrue()
    }

    @Test
    fun `a staged voice note leaves with a playable local copy so the pending bubble plays it offline`() = runTest {
        val r = rig()
        r.tray.stageBytes(byteArrayOf(1, 2), "voice_1.m4a", "audio/mp4")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        val sent = r.sentAttachments().single()
        assertThat(sent.fileUrl).isEqualTo("file:///previews/upload-0.voice.m4a")
        assertThat(r.previews.playable.single().first).isEqualTo("upload-0")
    }

    @Test
    fun `the playable copy is asked under the effects armed at send`() = runTest {
        val r = rig()
        r.composer.toggleEffect(MessageEffectFlags.VIEW_ONCE)
        r.tray.stageBytes(byteArrayOf(1, 2), "voice_1.m4a", "audio/mp4")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        assertThat(r.previews.playable.single().third.has(MessageEffectFlags.VIEW_ONCE)).isTrue()
    }

    @Test
    fun `a staged photo keeps no playable copy`() = runTest {
        val r = rig()
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        assertThat(r.sentAttachments().single().fileUrl).isNull()
    }

    private fun TestScope.sentPieces(r: Rig): Pair<List<ApiMessageAttachment>, List<UploadProvenance>> {
        advanceUntilIdle()
        r.composer.send()
        advanceUntilIdle()
        val provenances = mutableListOf<UploadProvenance>()
        coVerify { r.uploads.enqueueAs(any(), any(), any(), any(), any(), capture(provenances)) }
        val attachments = slot<List<ApiMessageAttachment>>()
        coVerify {
            r.repo.sendOptimistic(
                conversationId = "c1", content = any(), originalLanguage = any(), sender = me, replyToId = any(),
                effects = any(), messageType = any(), attachmentUploadCmids = any(), attachments = capture(attachments),
                origin = any(), clientMessageId = any(), beforeQueueing = any(),
            )
        }
        return attachments.captured to provenances
    }

    @Test
    fun `a piece chosen from the gallery, the files or a share leaves declared imported`() = runTest {
        val r = rig().also { it.ingestor.ingestsUris = true }
        r.tray.stageUris(listOf(Uri.parse("content://media/1")))

        val (attachments, provenances) = sentPieces(r)

        assertThat(provenances.single()).isEqualTo(UploadProvenance(ContentOrigin.IMPORTED))
        assertThat(attachments.single().origin).isEqualTo("imported")
    }

    @Test
    fun `a piece taken by the in-app camera leaves declared captured`() = runTest {
        val r = rig().also { it.ingestor.ingestsUris = true }
        r.tray.stageUrisAndWait(listOf(Uri.parse("content://camera/1")))

        val (attachments, provenances) = sentPieces(r)

        assertThat(provenances.single().capturedInApp).isTrue()
        assertThat(attachments.single().origin).isEqualTo("captured")
    }

    @Test
    fun `a file pasted into the field leaves declared pasted`() = runTest {
        val r = rig().also { it.ingestor.ingestsUris = true }
        val file = java.io.File.createTempFile("paste", ".png")
        r.tray.stageFile(file, "image/png", "capture.png", UploadProvenance(ContentOrigin.PASTED))

        val (attachments, provenances) = sentPieces(r)

        assertThat(provenances.single().origin).isEqualTo(ContentOrigin.PASTED)
        assertThat(attachments.single().origin).isEqualTo("pasted")
    }

    @Test
    fun `a piece staged without a known birth declares nothing`() = runTest {
        val r = rig()
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")

        val (attachments, provenances) = sentPieces(r)

        assertThat(provenances.single()).isEqualTo(UploadProvenance.NONE)
        assertThat(attachments.single().origin).isNull()
    }

    @Test
    fun `a voice note recorded in the conversation leaves declared a captured voice`() = runTest {
        val r = rig().also { it.ingestor.ingestsUris = true }
        val file = java.io.File.createTempFile("voice", ".m4a")
        r.tray.stageFile(file, "audio/mp4", provenance = UploadProvenance(ContentOrigin.CAPTURED))

        val (attachments, provenances) = sentPieces(r)

        assertThat(provenances.single()).isEqualTo(UploadProvenance(ContentOrigin.CAPTURED, AudioKind.VOICE))
        assertThat(attachments.single().audioKind).isEqualTo("voice")
    }

    @Test
    fun `an audio chosen from the files or a share leaves declared an imported file`() = runTest {
        val r = rig().also {
            it.ingestor.ingestsUris = true
            it.ingestor.describedMime = "audio/mpeg"
        }
        r.tray.stageUris(listOf(Uri.parse("content://files/reunion.mp3")))

        val (attachments, provenances) = sentPieces(r)

        assertThat(provenances.single()).isEqualTo(UploadProvenance(ContentOrigin.IMPORTED, AudioKind.FILE))
        assertThat(attachments.single().audioKind).isEqualTo("file")
    }

    @Test
    fun `an audio staged without a known birth is a file and a picture never gets an audio kind`() = runTest {
        val r = rig().also { it.ingestor.ingestsUris = true }
        r.tray.stageFile(java.io.File.createTempFile("reunion", ".m4a"), "audio/mp4", "Réunion.m4a")
        r.tray.stageFile(java.io.File.createTempFile("photo", ".jpg"), "image/jpeg", "photo.jpg")

        val (attachments, _) = sentPieces(r)

        assertThat(attachments.map { it.audioKind }).containsExactly("file", null)
    }

    @Test
    fun `the bubble is on screen before any piece is sealed into the upload queue`() = runTest {
        val r = rig()
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        r.tray.stageBytes(byteArrayOf(2), "b.jpg", "image/jpeg")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        assertThat(r.events.filterNot { it.startsWith("sharp:") }).containsExactly("bubble", "seal:upload-0", "seal:upload-1").inOrder()
    }

    @Test
    fun `pieces are sealed under the bubble they belong to`() = runTest {
        val r = rig()
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        advanceUntilIdle()
        val bubble = slot<String>()
        val messageCid = slot<String>()

        r.composer.send()
        advanceUntilIdle()

        coVerify(exactly = 1) {
            r.repo.sendOptimistic(
                conversationId = any(), content = any(), originalLanguage = any(), sender = any(), replyToId = any(),
                effects = any(), messageType = any(), attachmentUploadCmids = any(), attachments = any(),
                origin = any(), clientMessageId = capture(bubble), beforeQueueing = any(),
            )
        }
        coVerify(exactly = 1) { r.uploads.enqueueAs(any(), any(), any(), any(), capture(messageCid), any()) }
        assertThat(messageCid.captured).isEqualTo(bubble.captured)
    }

    @Test
    fun `a piece without a caption does not wait for the language identifier`() = runTest {
        val events = mutableListOf<String>()
        val r = rig(identifier = LanguageIdentifying { events += "identify"; LanguageIdentification("en", 0.99) }, events = events)
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        assertThat(events).containsExactly("bubble", "seal:upload-0", "sharp:upload-0").inOrder()
    }

    @Test
    fun `a failing seal cancels the pieces already queued and lets the failure reach the bubble`() = runTest {
        val r = rig()
        coEvery { r.uploads.enqueueAs(eq("upload-1"), any(), any(), any(), any(), any()) } throws IllegalStateException("disque plein")
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        r.tray.stageBytes(byteArrayOf(2), "b.jpg", "image/jpeg")
        advanceUntilIdle()

        r.composer.send()
        advanceUntilIdle()

        coVerify(exactly = 1) { r.uploads.cancel("upload-0") }
        coVerify(exactly = 0) { r.uploads.cancel("upload-1") }
    }
}
