package me.meeshy.sdk.outbox.senders

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.sdk.media.InMemoryOutgoingPhotoLocationStore
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.media.MediaRepository
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadProgressLedger
import me.meeshy.sdk.media.OutgoingMediaSanitizer
import me.meeshy.sdk.media.TusUploadRepository
import me.meeshy.sdk.media.UploadPiece
import me.meeshy.sdk.media.UploadedAttachmentIds
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MediaUploadResponse
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MediaApi
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import me.meeshy.sdk.outbox.DrainReport
import me.meeshy.sdk.outbox.MediaUploadPayload
import me.meeshy.sdk.outbox.OutboxAdmissionVerdict
import me.meeshy.sdk.outbox.OutboxDrainer
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxPlaintextAdmission
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.outbox.OutboxState
import me.meeshy.sdk.outbox.SendResult
import okhttp3.MultipartBody
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #26656 — dix photos d'un message partaient en dix requêtes ; les petites partent ensemble, chaque ligne se règle à son tour.
 * Deux passes de vidage qui se chevauchent n'envoient jamais deux fois la même : celles qu'une requête emmène l'attendent.
 */
@RunWith(RobolectricTestRunner::class)
class MessagePhotoUploaderTest {

    private lateinit var db: MeeshyDatabase
    private lateinit var outbox: OutboxRepository
    private lateinit var handler: UploadMediaHandler
    private val blobs = mockk<MediaBlobStore>(relaxed = true)
    private val media = mockk<MediaRepository>()
    private val progress = MediaUploadProgressLedger()
    private val landed = UploadedAttachmentIds()

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), MeeshyDatabase::class.java)
            .allowMainThreadQueries().build()
        outbox = OutboxRepository(db, db.outboxDao())
        handler = handlerOver(media)
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun handlerOver(media: MediaRepository) = UploadMediaHandler(
        blobs, media, mockk<TusUploadRepository>(), senderJson, progress,
        acknowledged = landed,
        network = InMemoryNetworkMonitor(),
        photos = MessagePhotoUploader(outbox, blobs, media, progress, senderJson),
    )

    private fun served(id: String) = UploadedMedia(id, "https://cdn/$id", "image/jpeg", 3L, null, null, null, null)

    private fun photoRow(cmid: String, conversationId: String = "c-1", messageCid: String? = "bubble-1", context: String? = null): OutboxEntity =
        outboxRow(
            OutboxKind.UPLOAD_MEDIA,
            targetId = cmid,
            cmid = cmid,
            lane = OutboxLanes.MEDIA,
            payload = encodedPayload(MediaUploadPayload(uploadContext = context, conversationId = conversationId, messageCid = messageCid)),
        )

    private suspend fun waiting(vararg rows: OutboxEntity, item: (String) -> MediaUploadItem = { photo(it) }) {
        rows.forEachIndexed { rank, row ->
            db.outboxDao().upsert(row.copy(createdAt = rank.toLong()))
            coEvery { blobs.get(row.cmid, any()) } returns item(row.cmid)
        }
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

    /** Une requête groupée qui dure jusqu'à ce que le témoin y réponde. */
    private inner class LastingRequest {
        val left = CompletableDeferred<Unit>()
        val answer = CompletableDeferred<NetworkResult<List<UploadedMedia?>>>()

        init {
            coEvery { media.uploadTogether(any(), "c-1") } coAnswers {
                left.complete(Unit)
                answer.await()
            }
        }
    }

    /** Une passe de vidage, comme celle du worker ; [reaching] dit la ligne à laquelle elle arrive. */
    private suspend fun pass(over: UploadMediaHandler = handler, reaching: suspend (String) -> Unit = {}): DrainReport {
        val admission = object : OutboxPlaintextAdmission {
            override suspend fun judge(row: OutboxEntity): OutboxAdmissionVerdict {
                reaching(row.cmid)
                return OutboxAdmissionVerdict.ADMIT
            }
        }
        return OutboxDrainer(outbox, mapOf(OutboxKind.UPLOAD_MEDIA to over), plaintextAdmission = admission).drainLane(OutboxLanes.MEDIA)
    }

    /** Une seconde passe, menée jusqu'à la photo [cmid] puis laissée libre d'agir : elle a le temps d'y faire vingt lectures. */
    private suspend fun CoroutineScope.passReaching(cmid: String, over: UploadMediaHandler = handler): Deferred<DrainReport> {
        val there = CompletableDeferred<Unit>()
        val second = async { pass(over) { if (it == cmid) there.complete(Unit) } }
        there.await()
        repeat(20) {
            outbox.row(cmid)
            yield()
        }
        return second
    }

    private fun aloneSends(): MutableList<String> = mutableListOf<String>().also { sent ->
        coEvery { media.upload(any(), any(), any(), any()) } coAnswers {
            val name = firstArg<List<MediaUploadItem>>().single().fileName
            sent += name
            NetworkResult.Success(listOf(served("alone-$name")))
        }
    }

    private suspend fun threePhotosWaiting() = waiting(photoRow("p1"), photoRow("p2"), photoRow("p3"))

    @Test
    fun `two overlapping passes over three photos make one request, and each photo settles once with its own piece`() = runTest {
        threePhotosWaiting()
        val request = LastingRequest()

        val first = async { pass() }
        request.left.await()
        val second = passReaching("p2")

        assertThat(outbox.stateOf("p2")).isEqualTo(OutboxState.PENDING)
        assertThat(outbox.stateOf("p3")).isEqualTo(OutboxState.PENDING)
        request.answer.complete(NetworkResult.Success(listOf(served("m1"), served("m2"), served("m3"))))

        assertThat(first.await().delivered + second.await().delivered).isEqualTo(3)
        coVerify(exactly = 1) { media.uploadTogether(any(), any()) }
        coVerify(exactly = 0) { media.upload(any(), any(), any(), any()) }
        assertThat(listOf("p1", "p2", "p3").map(landed::serverIdOf)).containsExactly("m1", "m2", "m3").inOrder()
        assertThat(outbox.hasWork()).isFalse()
        assertThat(progress.progress.value).isEmpty()
    }

    @Test
    fun `a shared request that fails gives its photos back, and the pass that waited sends each of them once, alone`() = runTest {
        threePhotosWaiting()
        val request = LastingRequest()
        val alone = aloneSends()

        val first = async { pass() }
        request.left.await()
        val second = passReaching("p2")
        assertThat(alone).isEmpty()
        request.answer.complete(NetworkResult.Failure(ApiError("cut", code = "NETWORK")))

        assertThat(first.await().stoppedOnTransientFailure).isTrue()
        assertThat(second.await().delivered).isEqualTo(2)
        assertThat(alone).containsExactly("p2.jpg", "p3.jpg").inOrder()
        coVerify(exactly = 1) { media.uploadTogether(any(), any()) }
        assertThat(outbox.stateOf("p1")).isEqualTo(OutboxState.PENDING)
    }

    @Test
    fun `a pass cancelled while its photos leave holds none of them`() = runTest {
        threePhotosWaiting()
        val request = LastingRequest()
        val alone = aloneSends()

        val first = async { pass() }
        request.left.await()
        val second = passReaching("p2")
        first.cancelAndJoin()

        assertThat(second.await().delivered).isEqualTo(2)
        assertThat(alone).containsExactly("p2.jpg", "p3.jpg").inOrder()
        assertThat(outbox.stateOf("p1")).isEqualTo(OutboxState.PENDING)
        assertThat(pass().delivered).isEqualTo(1)
        assertThat(alone).containsExactly("p2.jpg", "p3.jpg", "p1.jpg").inOrder()
        assertThat(progress.progress.value).isEmpty()
    }

    @Test
    fun `a photo another pass delivered while the request was being gathered is not taken along`() = runTest {
        threePhotosWaiting()
        coEvery { blobs.get("p2", any()) } coAnswers {
            outbox.markSucceeded("p2")
            photo("p2")
        }
        val sent = togetherAnswers(NetworkResult.Success(listOf(served("m1"), served("m3"))))

        assertThat(pass().delivered).isEqualTo(2)

        assertThat(sent.captured.map { it.item.fileName }).containsExactly("p1.jpg", "p3.jpg").inOrder()
        assertThat(landed.serverIdOf("p3")).isEqualTo("m3")
    }

    /**
     * La première passe rassemble encore ses photos quand une autre emmène les mêmes : elle ne reprend qu'une fois cette autre
     * requête finie sur [answer], avant qu'aucune de ses photos ne soit réglée. Rend les fichiers de chaque requête partie.
     */
    private suspend fun CoroutineScope.gatheredWhileAnotherRequestEnds(answer: NetworkResult<List<UploadedMedia?>>): List<List<String>> {
        waiting(photoRow("p1"), photoRow("p2"), photoRow("p3"), photoRow("p4"))
        val gathering = CompletableDeferred<Unit>()
        val ended = CompletableDeferred<Unit>()
        val requests = mutableListOf<List<String>>()
        coEvery { blobs.get("p4", any()) } coAnswers {
            if (gathering.complete(Unit)) ended.await()
            photo("p4")
        }
        coEvery { media.uploadTogether(any(), "c-1") } coAnswers {
            requests += firstArg<List<UploadPiece>>().map { it.item.fileName }
            answer
        }
        coEvery { media.upload(any(), any(), any(), any()) } coAnswers {
            val name = firstArg<List<MediaUploadItem>>().single().fileName
            requests += listOf(name)
            NetworkResult.Success(listOf(served("alone-$name")))
        }

        val first = async { pass() }
        gathering.await()
        val second = async {
            pass { cmid ->
                if (cmid == "p3") {
                    ended.complete(Unit)
                    first.await()
                }
            }
        }

        assertThat(first.await().delivered + second.await().delivered).isEqualTo(4)
        assertThat(outbox.hasWork()).isFalse()
        return requests
    }

    @Test
    fun `photos that landed with another request while this one was being gathered are not sent a second time`() = runTest {
        val requests = gatheredWhileAnotherRequestEnds(NetworkResult.Success(listOf(served("m2"), served("m3"), served("m4"))))

        assertThat(requests).containsExactly(listOf("p2.jpg", "p3.jpg", "p4.jpg"), listOf("p1.jpg")).inOrder()
        assertThat(listOf("p2", "p3", "p4").map(landed::serverIdOf)).containsExactly("m2", "m3", "m4").inOrder()
    }

    @Test
    fun `photos whose request was refused while another one was being gathered still leave one by one`() = runTest {
        val requests = gatheredWhileAnotherRequestEnds(NetworkResult.Failure(ApiError("too large", httpStatus = 413)))

        assertThat(requests.first()).containsExactly("p2.jpg", "p3.jpg", "p4.jpg").inOrder()
        assertThat(requests.drop(1)).containsExactly(listOf("p1.jpg"), listOf("p2.jpg"), listOf("p3.jpg"), listOf("p4.jpg"))
    }

    /** La passerelle du 2026-12-24 tait la pièce qu'elle a perdue (pas de `failed`) : deux pièces rendues pour trois fichiers. */
    @Test
    fun `an older gateway that does not say which photo it lost gets each of them again, alone and once, under two passes`() = runTest {
        threePhotosWaiting()
        val api = mockk<MediaApi>()
        val older = handlerOver(MediaRepository(api, OutgoingMediaSanitizer(InMemoryOutgoingPhotoLocationStore(true), Dispatchers.Unconfined)))
        val left = CompletableDeferred<Unit>()
        val answer = CompletableDeferred<Unit>()
        val requests = mutableListOf<List<String>>()
        coEvery { api.upload(any()) } coAnswers {
            val files = filesOf(firstArg())
            requests += files
            if (files.size > 1) {
                left.complete(Unit)
                answer.await()
            }
            olderGatewayAnswer(files.dropLast(if (files.size > 1) 1 else 0))
        }

        val first = async { pass(older) }
        left.await()
        val second = passReaching("p2", older)
        answer.complete(Unit)

        assertThat(first.await().delivered + second.await().delivered).isEqualTo(3)
        assertThat(requests.first()).containsExactly("p1.jpg", "p2.jpg", "p3.jpg").inOrder()
        assertThat(requests.drop(1)).containsExactly(listOf("p1.jpg"), listOf("p2.jpg"), listOf("p3.jpg"))
        assertThat(listOf("p1", "p2", "p3").map(landed::serverIdOf)).containsExactly("att-p1", "att-p2", "att-p3").inOrder()
        assertThat(outbox.hasWork()).isFalse()
    }

    private fun filesOf(parts: List<MultipartBody.Part>): List<String> =
        parts.mapNotNull { part -> part.headers?.get("Content-Disposition")?.substringAfter("filename=\"", "")?.substringBefore('"') }
            .filter { it.isNotEmpty() }

    private fun olderGatewayAnswer(kept: List<String>): ApiResponse<MediaUploadResponse> = senderJson.decodeFromString(
        kept.joinToString(prefix = """{"success":true,"data":{"attachments":[""", postfix = "]}}") { file ->
            val name = file.removeSuffix(".jpg")
            """{"id":"att-$name","fileName":"${name}_8b1f0c1e.jpg","originalName":"$file","mimeType":"image/jpeg","fileSize":3,""" +
                """"fileUrl":"/api/v1/attachments/file/2026%2F12%2F$file","width":640,"height":480,"uploadedBy":"u-1",""" +
                """"isAnonymous":false,"createdAt":"2026-12-24T10:00:00.000Z"}"""
        },
    )
}
