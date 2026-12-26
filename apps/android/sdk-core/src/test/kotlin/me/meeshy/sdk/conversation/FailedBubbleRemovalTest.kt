package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.serialization.encodeToString
import me.meeshy.core.crypto.primitives.StreamingSeal
import me.meeshy.sdk.media.MediaBlobFiles
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.media.MediaLoss
import me.meeshy.sdk.media.MediaOnlineOnly
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.outbox.MediaUploadPayload
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxMutation
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** #26580 — la bulle d'une pièce du Kernel en échec se retire tout de suite, avec son téléversement et ses octets scellés. */
@RunWith(RobolectricTestRunner::class)
class FailedBubbleRemovalTest {
    @get:Rule val folder = TemporaryFolder()

    private val sender = MeeshyUser(id = "me", username = "atabeth", displayName = "Atabeth")
    private val sealed by lazy { File(folder.root, "media-outbox") }
    private val seal = StreamingSeal.ephemeral()

    private inner class Scene(val harness: MessageCollaboratorHarness) {
        val blobs = MediaBlobStore(harness.database.mediaBlobDao(), MediaBlobFiles(sealed) { seal })
        val coordinator = with(harness) { MessageSendCoordinator(database, database.messageDao(), outbox, clock, blobs = blobs) }

        /** Une bulle dont la pièce [upload] a échoué pour [reason], et son message avec elle. */
        suspend fun failedBubble(upload: String, reason: String): String {
            queueUpload(upload)
            val cid = coordinator.sendOptimistic("c1", "la photo", "fr", sender, attachmentUploadCmids = listOf(upload))
            fail(upload, cid, reason)
            return cid
        }

        suspend fun queueUpload(cmid: String, messageCid: String? = null) {
            blobs.put(cmid, MediaUploadItem(byteArrayOf(1, 2, 3), "a.pdf", "application/pdf", memoryOnly = true))
            val payload = MeeshyApi.json.encodeToString(MediaUploadPayload(conversationId = "c1", messageCid = messageCid))
            harness.outbox.enqueue(OutboxMutation(OutboxKind.UPLOAD_MEDIA, OutboxLanes.MEDIA, targetId = cmid, payload = payload, cmid = cmid))
        }

        suspend fun fail(upload: String, cid: String, reason: String) {
            harness.outbox.markExhausted(upload, reason)
            harness.outbox.markExhausted(cid, reason)
            coordinator.markSendFailed(cid, reason)
        }

        suspend fun assertNothingLeft(upload: String, cid: String) {
            assertThat(harness.database.messageDao().find(cid)).isNull()
            assertThat(harness.outbox.row(cid)).isNull()
            assertThat(harness.outbox.row(upload)).isNull()
            assertThat(blobs.has(upload)).isFalse()
            assertThat(sealed.listFiles().orEmpty().filter { it.isFile }).isEmpty()
        }
    }

    @Test
    fun `removing the bubble of a failed Kernel piece leaves neither its upload nor its bytes`() = runHarnessTest { harness ->
        val scene = Scene(harness)
        val cid = scene.failedBubble("piece", MediaOnlineOnly.REASON)
        assertThat(scene.blobs.has("piece")).isTrue()

        scene.coordinator.clearSendMessageRow(cid)

        scene.assertNothingLeft("piece", cid)
    }

    @Test
    fun `tapping a bubble whose piece is lost removes its upload and its bytes too`() = runHarnessTest { harness ->
        val scene = Scene(harness)
        val cid = scene.failedBubble("piece", MediaLoss.REASON)

        scene.coordinator.retrySend(cid)

        scene.assertNothingLeft("piece", cid)
    }

    @Test
    fun `a bubble that never got its message row removes the uploads that name it`() = runHarnessTest { harness ->
        val scene = Scene(harness)
        val cid = scene.failedBubble("piece", MediaOnlineOnly.REASON)
        harness.outbox.discard("piece")
        harness.outbox.discard(cid)
        scene.queueUpload("piece", messageCid = cid)

        scene.coordinator.clearSendMessageRow(cid)

        scene.assertNothingLeft("piece", cid)
    }

    @Test
    fun `cancelling a message still waiting for its piece removes the bytes with the upload`() = runHarnessTest { harness ->
        val scene = Scene(harness)
        scene.queueUpload("piece")
        val cid = scene.coordinator.sendOptimistic("c1", "la photo", "fr", sender, attachmentUploadCmids = listOf("piece"))

        scene.coordinator.cancelPendingSend(cid)

        scene.assertNothingLeft("piece", cid)
    }
}
