package me.meeshy.sdk.media

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import me.meeshy.core.crypto.primitives.StreamingSeal
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.composer.AttachmentThumbnail
import me.meeshy.sdk.composer.AttachmentThumbnailing
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MediaAttachmentWire
import me.meeshy.sdk.model.MediaUploadResponse
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.composer.PendingAttachmentType
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.MediaApi
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.outbox.SendResult
import me.meeshy.sdk.outbox.senders.UploadMediaHandler
import okhttp3.MultipartBody
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import retrofit2.HttpException
import retrofit2.Response

/**
 * #24584 — une pièce sortie du Kernel, de la file jusqu'à l'accusé de la passerelle : ses octets partent sans leur lieu,
 * et ni la copie nettoyée, ni l'aperçu, ni les caches de lecture n'en gardent rien en clair. Chaque témoin joue la MÊME
 * pièce ordinaire à côté : sans elle, une chaîne qui n'écrirait jamais rien passerait aussi.
 */
@RunWith(RobolectricTestRunner::class)
class MemoryOnlyUploadTest {
    @get:Rule val folder = TemporaryFolder()

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private lateinit var db: MeeshyDatabase
    private lateinit var blobs: MediaBlobStore
    private lateinit var queue: MediaUploadQueue
    private lateinit var outbox: OutboxRepository
    private val seal = StreamingSeal.ephemeral()
    private val adopted = RecordingUploadedMediaCache()
    private val api = mockk<MediaApi>()
    private val scratch by lazy { File(folder.root, "outgoing-clean") }

    private class Sent(val multipart: ByteArray, val filesInClear: List<String>)

    private val sent = mutableListOf<Sent>()

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(context, MeeshyDatabase::class.java)
            .allowMainThreadQueries().build()
        blobs = MediaBlobStore(db.mediaBlobDao(), MediaBlobFiles(folder.newFolder("media-outbox")) { seal })
        outbox = OutboxRepository(db, db.outboxDao())
        queue = MediaUploadQueue(blobs, outbox)
    }

    @After
    fun tearDown() = db.close()

    private fun fixture(name: String): ByteArray =
        requireNotNull(javaClass.classLoader?.getResourceAsStream("media-location/$name")) { name }.use { it.readBytes() }

    /** Une photo dont l'EXIF porte un GPS et le XMP « SECRETGPS » ; son image est assez longue pour se reconnaître dans un fichier. */
    private fun photoWithLocation(): ByteArray {
        fun segment(marker: Int, payload: ByteArray) =
            byteArrayOf(0xFF.toByte(), marker.toByte(), ((payload.size + 2) shr 8).toByte(), (payload.size + 2).toByte()) + payload
        val tiff = ByteBuffer.allocate(96).order(ByteOrder.LITTLE_ENDIAN)
        tiff.put("II".toByteArray()).putShort(0x2A).putInt(8).putShort(1)
        tiff.putShort(0x8825.toShort()).putShort(4).putInt(1).putInt(0x30).putInt(0)
        tiff.position(0x30)
        tiff.putShort(1).putShort(1).putShort(2).putInt(2).putInt('N'.code).putInt(0)
        return byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
            segment(0xE1, "Exif\u0000\u0000".toByteArray(Charsets.ISO_8859_1) + tiff.array()) +
            segment(0xE1, "http://ns.adobe.com/xap/1.0/\u0000SECRETGPS".toByteArray(Charsets.ISO_8859_1)) +
            segment(0xDA, byteArrayOf(1, 1, 0, 0, 63, 0)) + ByteArray(2_000) { (it * 7 % 251).toByte() } + byteArrayOf(0xFF.toByte(), 0xD9.toByte())
    }

    private fun String.occursIn(bytes: ByteArray) = String(bytes, Charsets.ISO_8859_1).contains(this)

    private fun sampleOf(content: ByteArray): ByteArray = content.copyOfRange(content.size / 2, content.size / 2 + SAMPLE)

    /** Tout fichier de l'appareil, caches et dossiers de l'app compris, qui porte un morceau du média tel quel. */
    private fun filesInClear(piece: ByteArray): List<String> =
        sequenceOf(folder.root, context.dataDir).flatMap { it.walkTopDown() }.filter { it.isFile }.filter { String(piece, Charsets.ISO_8859_1).occursIn(it.readBytes()) }.map { it.name }.toList()

    private suspend fun send(content: ByteArray, name: String, mime: String, memoryOnly: Boolean): SendResult {
        val sample = sampleOf(content)
        coEvery { api.upload(any()) } coAnswers {
            val parts = firstArg<List<MultipartBody.Part>>()
            val multipart = Buffer().also { sink -> parts.forEach { it.body.writeTo(sink) } }.readByteArray()
            val stored = parts.maxOf { it.body.contentLength() }
            sent += Sent(multipart, filesInClear(sample))
            ApiResponse(
                success = true,
                data = MediaUploadResponse(listOf(MediaAttachmentWire(id = "a1", fileUrl = "2026/12/$name", mimeType = mime, fileSize = stored))),
            )
        }
        val item = if (memoryOnly) {
            MediaUploadItem(content.copyOf(), name, mime, memoryOnly = true)
        } else {
            MediaUploadItem(content.copyOf(), name, mime)
        }
        val cmid = queue.enqueue(item)
        return handler().send(outbox.deliverable(OutboxLanes.MEDIA).single { it.cmid == cmid })
    }

    private fun handler(): UploadMediaHandler {
        val sanitizer = OutgoingMediaSanitizer(InMemoryOutgoingPhotoLocationStore(false), Dispatchers.Unconfined, scratch)
        return UploadMediaHandler(
            blobs, MediaRepository(api, sanitizer, adopted.seeder()), mockk<TusUploadRepository>(), MeeshyApi.json, MediaUploadProgressLedger(),
        )
    }

    @Test
    fun `a Kernel video leaves without its location, and no cleaned copy of it is ever written`() = runTest {
        val video = fixture("video_location.mp4")

        assertThat(send(video, "clip.mp4", "video/mp4", memoryOnly = true)).isEqualTo(SendResult.SuccessWithId("a1"))
        assertThat("loci".occursIn(video)).isTrue()
        assertThat("loci".occursIn(sent.single().multipart)).isFalse()
        assertThat(sent.single().multipart.size).isEqualTo(video.size)
        assertThat(sent.single().filesInClear).isEmpty()
        assertThat(scratch.exists()).isFalse()

        send(video, "clip.mp4", "video/mp4", memoryOnly = false)
        assertThat(sent.last().filesInClear).isNotEmpty()
        assertThat(sent.last().multipart).isEqualTo(sent.first().multipart)
    }

    @Test
    fun `a Kernel photo leaves without its location, and no file of the phone ever holds it`() = runTest {
        val photo = photoWithLocation()

        assertThat(send(photo, "plage.jpg", "image/jpeg", memoryOnly = true)).isEqualTo(SendResult.SuccessWithId("a1"))
        listOf("SECRETGPS", "Exif").forEach { trace ->
            assertThat(trace.occursIn(photo)).isTrue()
            assertThat(trace.occursIn(sent.single().multipart)).isFalse()
        }
        assertThat(String(sampleOf(photo), Charsets.ISO_8859_1).occursIn(sent.single().multipart)).isTrue()
        assertThat(sent.single().filesInClear).isEmpty()
        assertThat(filesInClear(sampleOf(photo))).isEmpty()

        File(context.cacheDir.apply { mkdirs() }, "copie.jpg").writeBytes(photo)
        assertThat(filesInClear(sampleOf(photo))).containsExactly("copie.jpg")
    }

    @Test
    fun `a Kernel piece that has just left enters no reading cache`() = runTest {
        listOf("video_location.mp4" to "video/mp4", "voice_location.m4a" to "audio/mp4").forEach { (name, mime) ->
            send(fixture(name), name, mime, memoryOnly = true)
        }
        send(photoWithLocation(), "plage.jpg", "image/jpeg", memoryOnly = true)
        assertThat(adopted.adoptions).isEmpty()

        send(fixture("video_location.mp4"), "clip.mp4", "video/mp4", memoryOnly = false)
        send(photoWithLocation(), "plage.jpg", "image/jpeg", memoryOnly = false)
        assertThat(adopted.adoptions).hasSize(2)
    }

    private suspend fun failingUpload(memoryOnly: Boolean, status: Int = 503): Pair<SendResult, String> {
        coEvery { api.upload(any()) } throws HttpException(Response.error<Any>(status, "".toResponseBody()))
        val cmid = queue.enqueue(MediaUploadItem(byteArrayOf(1, 2, 3), "a.pdf", "application/pdf", memoryOnly = memoryOnly))
        return handler().send(outbox.deliverable(OutboxLanes.MEDIA).single { it.cmid == cmid }) to cmid
    }

    @Test
    fun `a Kernel piece that does not get through fails at once, and stays ready for a new try`() = runTest {
        val (kernel, held) = failingUpload(memoryOnly = true)
        assertThat(kernel).isEqualTo(SendResult.PermanentFailure(MediaOnlineOnly.REASON))
        assertThat(blobs.get(held)!!.bytes).isEqualTo(byteArrayOf(1, 2, 3))

        val row = outbox.deliverable(OutboxLanes.MEDIA).single { it.cmid == held }
        handler().onExhausted(row.copy(lastError = MediaOnlineOnly.REASON))
        assertThat(blobs.has(held)).isTrue()
        handler().onExhausted(row.copy(lastError = MediaLoss.REASON))
        assertThat(blobs.has(held)).isFalse()

        assertThat(failingUpload(memoryOnly = false).first).isEqualTo(SendResult.TransientFailure)
    }

    @Test
    fun `the mark is sealed with the octets and comes back with them, for the account that queued them`() = runTest {
        val content = byteArrayOf(1, 2, 3)
        blobs.put("kernel", MediaUploadItem(content, "a.jpg", "image/jpeg", memoryOnly = true))
        blobs.put("plain", MediaUploadItem(content, "a.jpg", "image/jpeg"))

        assertThat(blobs.get("kernel")!!.memoryOnly).isTrue()
        assertThat(blobs.get("kernel")!!.bytes).isEqualTo(content)
        assertThat(blobs.get("plain")!!.memoryOnly).isFalse()
        assertThat(blobs.get("kernel", ownerId = "someone-else")).isNull()
    }

    @Test
    fun `a Kernel piece waiting to leave gets no preview, no playable copy and no sharp copy, at the restart either`() = runTest {
        val directory = File(folder.root, "pending-previews")
        val encoder = object : SanitizedImageEncoding {
            override fun encode(open: () -> java.io.InputStream, target: File): Boolean {
                target.parentFile?.mkdirs()
                open().use { target.writeBytes(it.readBytes()) }
                return true
            }
        }
        val thumbnailer = object : AttachmentThumbnailing {
            override suspend fun thumbnail(file: File, type: PendingAttachmentType, outputDir: File, id: String): AttachmentThumbnail? = null
        }
        val previews = PendingMediaPreviews(directory, thumbnailer, Dispatchers.Unconfined, encoder)
        val photo = MediaUploadItem(byteArrayOf(1, 2, 3), "a.jpg", "image/jpeg", memoryOnly = true)
        val voice = MediaUploadItem(byteArrayOf(1, 2, 3), "a.m4a", "audio/mp4", memoryOnly = true)

        previews.keepSharp("k1", photo, MessageEffects())
        assertThat(previews.keepPlayable("k2", voice, MessageEffects())).isNull()
        assertThat(directory.listFiles().orEmpty()).isEmpty()

        // Au redémarrage, la pièce est celle que le magasin scellé rend, sa marque relue avec ses octets.
        blobs.put("k1", photo)
        blobs.put("p1", MediaUploadItem(byteArrayOf(1, 2, 3), "a.jpg", "image/jpeg"))
        val waiting = ApiMessage(
            id = "m1", conversationId = "c1",
            attachments = listOf("k1", "p1").map { ApiMessageAttachment(id = it, mimeType = "image/jpeg", effectFlags = 0L) },
        )
        PendingSharpRevival({ listOf(waiting) }, { blobs.get(it) }, previews).revive()

        assertThat(previews.sharpUrlFor("k1")).isNull()
        assertThat(previews.sharpUrlFor("p1")).isNotNull()
        assertThat(directory.listFiles().orEmpty().toList()).hasSize(1)
    }

    @Test
    fun `a plan applied while reading gives the octets it renders in memory, from any offset`() {
        val content = ByteArray(200_000) { (it % 251).toByte() }
        val plan = MediaPlan(
            listOf(MediaPlan.Piece.Literal(byteArrayOf(9, 8, 7)), MediaPlan.Piece.Source(10, 90_000), MediaPlan.Piece.Source(100_000, 200_000)),
            listOf(MediaEdit.Zero(65_000, 70_000), MediaEdit.Overwrite(65_534, byteArrayOf(1, 2, 3, 4)), MediaEdit.Zero(150_000, 150_001)),
        )
        val expected = plan.render(content)
        val planned = PlannedSource(MediaUploadSource.InMemory(content), plan)

        assertThat(planned.size).isEqualTo(expected.size.toLong())
        listOf(0, 1, 3, 4, 65_527, 89_993, 89_994, 150_000, expected.size - 1, expected.size).forEach { offset ->
            assertThat(planned.open(offset.toLong()).use { it.readBytes() }).isEqualTo(expected.copyOfRange(offset, expected.size))
        }
        assertThat(planned.open(2).use { it.read() }).isEqualTo(7)
    }

    private companion object {
        const val SAMPLE = 64
    }
}
