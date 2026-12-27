package me.meeshy.sdk.outbox.senders

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.media.MediaRepository
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadProgressLedger
import me.meeshy.sdk.media.TusUploadRepository
import me.meeshy.sdk.media.UploadPiece
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import me.meeshy.sdk.outbox.MediaUploadPayload
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.outbox.SendResult
import org.junit.Test

/** #26656 — dix photos d'un message partaient en dix requêtes ; les petites partent ensemble, chaque ligne se règle à son tour. */
class MessagePhotoUploaderTest {

    private val outbox = mockk<OutboxRepository>()
    private val blobs = mockk<MediaBlobStore>(relaxed = true)
    private val media = mockk<MediaRepository>()
    private val progress = MediaUploadProgressLedger()
    private val photos = MessagePhotoUploader(outbox, blobs, media, progress, senderJson)
    private val handler = UploadMediaHandler(blobs, media, mockk<TusUploadRepository>(), senderJson, progress, photos = photos, network = InMemoryNetworkMonitor())

    private fun served(id: String) = UploadedMedia(id, "https://cdn/$id", "image/jpeg", 3L, null, null, null, null)

    private fun photoRow(cmid: String, conversationId: String = "c-1", messageCid: String? = "bubble-1", context: String? = null): OutboxEntity =
        outboxRow(
            OutboxKind.UPLOAD_MEDIA,
            targetId = cmid,
            cmid = cmid,
            payload = encodedPayload(MediaUploadPayload(uploadContext = context, conversationId = conversationId, messageCid = messageCid)),
        )

    private fun waiting(vararg rows: OutboxEntity, item: (String) -> MediaUploadItem = { photo(it) }) {
        coEvery { outbox.pendingRows(OutboxKind.UPLOAD_MEDIA) } returns rows.toList()
        rows.forEach { row -> coEvery { blobs.get(row.cmid, any()) } returns item(row.cmid) }
    }

    private fun photo(name: String, bytes: Int = 3, mime: String = "image/jpeg", memoryOnly: Boolean = false) =
        MediaUploadItem(ByteArray(bytes), "$name.jpg", mime, memoryOnly = memoryOnly)

    private fun togetherAnswers(answer: NetworkResult<List<UploadedMedia?>>) = slot<List<UploadPiece>>().also { sent ->
        coEvery { media.uploadTogether(capture(sent), "c-1") } returns answer
    }

    private fun aloneAnswers(id: String) =
        coEvery { media.upload(any(), any(), any(), any()) } returns NetworkResult.Success(listOf(served(id)))

    @Test
    fun `the small photos of a message leave in one request and each row settles with its own piece`() = runTest {
        val rows = listOf(photoRow("p1"), photoRow("p2"), photoRow("p3"))
        waiting(*rows.toTypedArray())
        val sent = togetherAnswers(NetworkResult.Success(listOf(served("m1"), served("m2"), served("m3"))))

        val results = rows.map { handler.send(it) }

        assertThat(results).containsExactly(
            SendResult.SuccessWithId("m1"), SendResult.SuccessWithId("m2"), SendResult.SuccessWithId("m3"),
        ).inOrder()
        assertThat(sent.captured.map { it.item.fileName }).containsExactly("p1.jpg", "p2.jpg", "p3.jpg").inOrder()
        coVerify(exactly = 1) { media.uploadTogether(any(), any()) }
        coVerify(exactly = 0) { media.upload(any(), any(), any(), any()) }
        assertThat(progress.progress.value).isEmpty()
    }

    @Test
    fun `a single photo keeps its ordinary upload`() = runTest {
        waiting(photoRow("p1"))
        aloneAnswers("m1")

        assertThat(handler.send(photoRow("p1"))).isEqualTo(SendResult.SuccessWithId("m1"))

        coVerify(exactly = 0) { media.uploadTogether(any(), any()) }
    }

    @Test
    fun `another bubble, another conversation, a voice, a kernel piece and a heavy photo never join the request`() = runTest {
        val rows = listOf(
            photoRow("p1"), photoRow("p2"), photoRow("other", messageCid = "bubble-2"), photoRow("elsewhere", conversationId = "c-2"),
            photoRow("voice"), photoRow("kernel"), photoRow("heavy"), photoRow("story", context = "story"),
            photoRow("someone").copy(ownerId = "b"), photoRow("cancelled").copy(cancelRequestedAt = 1L),
        )
        waiting(*rows.toTypedArray()) { cmid ->
            when (cmid) {
                "voice" -> photo(cmid, mime = "audio/mp4")
                "kernel" -> photo(cmid, memoryOnly = true)
                "heavy" -> photo(cmid, bytes = MessagePhotoUploader.MAX_BYTES.toInt())
                else -> photo(cmid)
            }
        }
        val sent = togetherAnswers(NetworkResult.Success(listOf(served("m1"), served("m2"))))

        handler.send(rows.first())

        assertThat(sent.captured.map { it.item.fileName }).containsExactly("p1.jpg", "p2.jpg").inOrder()
    }

    @Test
    fun `a photo the gateway did not keep leaves again alone, the others are not sent twice`() = runTest {
        val rows = listOf(photoRow("p1"), photoRow("p2"), photoRow("p3"))
        waiting(*rows.toTypedArray())
        togetherAnswers(NetworkResult.Success(listOf(served("m1"), null, served("m3"))))
        aloneAnswers("m2-again")

        val results = rows.map { handler.send(it) }

        assertThat(results).containsExactly(
            SendResult.SuccessWithId("m1"), SendResult.SuccessWithId("m2-again"), SendResult.SuccessWithId("m3"),
        ).inOrder()
        coVerify(exactly = 1) { media.uploadTogether(any(), any()) }
        coVerify(exactly = 1) { media.upload(any(), any(), any(), any()) }
    }

    @Test
    fun `a refused request is judged at once on the first photo alone`() = runTest {
        val rows = listOf(photoRow("p1"), photoRow("p2"))
        waiting(*rows.toTypedArray())
        togetherAnswers(NetworkResult.Failure(ApiError("too large", httpStatus = 413)))
        aloneAnswers("m1")

        assertThat(handler.send(rows.first())).isEqualTo(SendResult.SuccessWithId("m1"))
        assertThat(handler.send(rows.last())).isEqualTo(SendResult.SuccessWithId("m1"))

        coVerify(exactly = 1) { media.uploadTogether(any(), any()) }
        coVerify(exactly = 2) { media.upload(any(), any(), any(), any()) }
    }

    @Test
    fun `a cut request waits, then its photos leave one by one`() = runTest {
        val rows = listOf(photoRow("p1"), photoRow("p2"))
        waiting(*rows.toTypedArray())
        togetherAnswers(NetworkResult.Failure(ApiError("cut", code = "NETWORK")))
        aloneAnswers("m1")

        assertThat(handler.send(rows.first())).isEqualTo(SendResult.TransientFailure)
        coVerify(exactly = 0) { media.upload(any(), any(), any(), any()) }
        assertThat(progress.progress.value).isEmpty()

        assertThat(handler.send(rows.first())).isEqualTo(SendResult.SuccessWithId("m1"))
        coVerify(exactly = 1) { media.uploadTogether(any(), any()) }
    }
}
