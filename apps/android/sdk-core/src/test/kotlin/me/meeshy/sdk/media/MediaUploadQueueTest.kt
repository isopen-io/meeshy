package me.meeshy.sdk.media

import me.meeshy.sdk.model.AudioKind
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.model.media.TusUploadContext
import me.meeshy.sdk.outbox.MediaUploadPayload
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.outbox.OutboxState
import me.meeshy.sdk.outbox.kindEnum
import me.meeshy.sdk.outbox.stateEnum
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class MediaUploadQueueTest {

    private lateinit var db: MeeshyDatabase
    private lateinit var blobStore: MediaBlobStore
    private lateinit var outbox: OutboxRepository
    private lateinit var queue: MediaUploadQueue

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(
            ApplicationProvider.getApplicationContext(),
            MeeshyDatabase::class.java,
        ).allowMainThreadQueries().build()
        blobStore = MediaBlobStore(db.mediaBlobDao(), MediaBlobFiles(kotlin.io.path.createTempDirectory("blobs").toFile()) { me.meeshy.core.crypto.primitives.StreamingSeal.ephemeral() })
        outbox = OutboxRepository(db, db.outboxDao())
        queue = MediaUploadQueue(blobStore, outbox)
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun item(
        bytes: ByteArray = byteArrayOf(1, 2, 3),
        fileName: String = "photo.jpg",
        mimeType: String = "image/jpeg",
    ) = MediaUploadItem(bytes = bytes, fileName = fileName, mimeType = mimeType)

    @Test
    fun `enqueue stores the bytes retrievable by the returned cmid`() = runTest {
        val cmid = queue.enqueue(item(bytes = byteArrayOf(4, 5, 6), fileName = "clip.mp4", mimeType = "video/mp4"))

        val stored = blobStore.get(cmid)
        assertThat(stored).isNotNull()
        assertThat(stored!!.bytes).isEqualTo(byteArrayOf(4, 5, 6))
        assertThat(stored.fileName).isEqualTo("clip.mp4")
        assertThat(stored.mimeType).isEqualTo("video/mp4")
    }

    @Test
    fun `enqueue queues an UPLOAD_MEDIA row on the media lane keyed by the cmid`() = runTest {
        val cmid = queue.enqueue(item())

        val rows = outbox.deliverable(OutboxLanes.MEDIA)
        assertThat(rows).hasSize(1)
        val row = rows.single()
        assertThat(row.cmid).isEqualTo(cmid)
        assertThat(row.targetId).isEqualTo(cmid)
        assertThat(row.kindEnum).isEqualTo(OutboxKind.UPLOAD_MEDIA)
        assertThat(row.stateEnum).isEqualTo(OutboxState.PENDING)
        assertThat(row.dependsOn).isNull()
    }

    @Test
    fun `enqueueAs keeps the cmid its caller already gave the media, for its bytes and its row`() = runTest {
        queue.enqueueAs("cmid_given", item(bytes = byteArrayOf(7, 8)), context = TusUploadContext.STORY)

        assertThat(blobStore.get("cmid_given")?.bytes).isEqualTo(byteArrayOf(7, 8))
        val row = outbox.deliverable(OutboxLanes.MEDIA).single()
        assertThat(row.cmid).isEqualTo("cmid_given")
        assertThat(row.targetId).isEqualTo("cmid_given")
    }

    @Test
    fun `enqueue without a context leaves the row payload blank (legacy MessageAttachment upload)`() = runTest {
        queue.enqueue(item())

        val row = outbox.deliverable(OutboxLanes.MEDIA).single()
        assertThat(row.payload).isEmpty()
    }

    @Test
    fun `enqueue with a TUS context persists it on the row for the drain sender to read`() = runTest {
        queue.enqueue(item(), context = TusUploadContext.STORY)

        val row = outbox.deliverable(OutboxLanes.MEDIA).single()
        val payload = Json.decodeFromString<MediaUploadPayload>(row.payload)
        assertThat(payload.uploadContext).isEqualTo(TusUploadContext.STORY.wire)
    }

    @Test
    fun `a chat piece keeps how it was born on its row, so a retry declares it too`() = runTest {
        queue.enqueue(
            item(),
            conversationId = "c-1",
            provenance = me.meeshy.sdk.model.media.UploadProvenance(me.meeshy.sdk.model.ContentOrigin.PASTED),
        )

        val row = outbox.deliverable(OutboxLanes.MEDIA).single()
        val payload = Json.decodeFromString<MediaUploadPayload>(row.payload)
        assertThat(payload.provenance.origin).isEqualTo(me.meeshy.sdk.model.ContentOrigin.PASTED)
        assertThat(payload.audioKind).isNull()
    }

    @Test
    fun `a voicemail keeps the missed call it follows on its row, so a retry still declares it`() = runTest {
        queue.enqueue(
            item(),
            conversationId = "c-1",
            provenance = me.meeshy.sdk.model.media.AudioCaptureProvenance.voicemail("507f1f77bcf86cd799439011"),
        )

        val row = outbox.deliverable(OutboxLanes.MEDIA).single()
        val payload = Json.decodeFromString<MediaUploadPayload>(row.payload)
        assertThat(payload.voicemailCallId).isEqualTo("507f1f77bcf86cd799439011")
        assertThat(payload.provenance.declaredVoicemailCallId).isEqualTo("507f1f77bcf86cd799439011")
        assertThat(payload.provenance.audioKind).isEqualTo(me.meeshy.sdk.model.AudioKind.VOICEMAIL)
    }

    @Test
    fun `a row written before provenance existed reads as declaring nothing`() {
        val payload = Json.decodeFromString<MediaUploadPayload>("""{"conversationId":"c-1"}""")
        assertThat(payload.provenance).isEqualTo(me.meeshy.sdk.model.media.UploadProvenance.NONE)
    }

    @Test
    fun `a chat attachment names its destination conversation, and keeps the legacy upload path`() = runTest {
        queue.enqueue(item(), conversationId = "c-1")

        val row = outbox.deliverable(OutboxLanes.MEDIA).single()
        val payload = Json.decodeFromString<MediaUploadPayload>(row.payload)
        assertThat(payload.conversationId).isEqualTo("c-1")
        assertThat(payload.uploadContext).isNull()
    }

    @Test
    fun `independent enqueues produce distinct rows and blobs`() = runTest {
        val first = queue.enqueue(item(bytes = byteArrayOf(1), fileName = "a.jpg"))
        val second = queue.enqueue(item(bytes = byteArrayOf(2), fileName = "b.jpg"))

        assertThat(first).isNotEqualTo(second)
        assertThat(outbox.deliverable(OutboxLanes.MEDIA).map { it.cmid })
            .containsExactly(first, second)
        assertThat(blobStore.get(first)!!.fileName).isEqualTo("a.jpg")
        assertThat(blobStore.get(second)!!.fileName).isEqualTo("b.jpg")
    }

    @Test
    fun `cancel drops both the outbox row and the stored blob for the cmid`() = runTest {
        val cmid = queue.enqueue(item())

        queue.cancel(cmid)

        assertThat(outbox.deliverable(OutboxLanes.MEDIA)).isEmpty()
        assertThat(outbox.stateOf(cmid)).isNull()
        assertThat(blobStore.get(cmid)).isNull()
    }

    @Test
    fun `cancel leaves other queued uploads untouched`() = runTest {
        val keep = queue.enqueue(item(bytes = byteArrayOf(1), fileName = "keep.jpg"))
        val drop = queue.enqueue(item(bytes = byteArrayOf(2), fileName = "drop.jpg"))

        queue.cancel(drop)

        assertThat(outbox.deliverable(OutboxLanes.MEDIA).map { it.cmid }).containsExactly(keep)
        assertThat(blobStore.get(keep)!!.fileName).isEqualTo("keep.jpg")
        assertThat(blobStore.get(drop)).isNull()
    }

    @Test
    fun `cancel of an unknown cmid is a no-op`() = runTest {
        val cmid = queue.enqueue(item())

        queue.cancel("never-queued")

        assertThat(outbox.deliverable(OutboxLanes.MEDIA).map { it.cmid }).containsExactly(cmid)
        assertThat(blobStore.get(cmid)).isNotNull()
    }

    @Test
    fun `#21810 a sound waiting for the network keeps the nature it was born with`() = runTest {
        queue.enqueue(item(fileName = "podcast.mp3", mimeType = "audio/mpeg").declaredAs(AudioKind.FILE), context = TusUploadContext.POST)

        val payload = Json.decodeFromString(MediaUploadPayload.serializer(), outbox.deliverable(OutboxLanes.MEDIA).single().payload)
        assertThat(payload.provenance.audioKind).isEqualTo(AudioKind.FILE)
    }
}
