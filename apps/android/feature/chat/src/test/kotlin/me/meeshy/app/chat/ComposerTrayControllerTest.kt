package me.meeshy.app.chat

import me.meeshy.sdk.media.MediaUploadItem
import android.net.Uri
import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.composer.AttachmentIngesting
import me.meeshy.sdk.composer.AttachmentSourceInfo
import me.meeshy.sdk.composer.IngestedFile
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.composer.ComposerAttachmentLimits
import me.meeshy.sdk.model.composer.PendingAttachmentPhase
import me.meeshy.sdk.model.composer.PendingAttachmentType
import me.meeshy.core.kernel.vault.KernelPickEvent
import me.meeshy.sdk.network.InMemoryNetworkMonitor
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ComposerTrayControllerTest {

    private class FakeIngestor : AttachmentIngesting {
        val infos = mutableMapOf<String, AttachmentSourceInfo>()
        val failing = mutableSetOf<String>()
        val gates = mutableMapOf<String, CompletableDeferred<Unit>>()
        val deleted = mutableListOf<String>()
        val ingested = mutableListOf<String>()
        val copiedSizes = mutableMapOf<String, Long>()
        val progress = mutableMapOf<String, Float>()
        val started = mutableListOf<String>()

        override suspend fun describe(uri: Uri): AttachmentSourceInfo =
            infos[uri.toString()] ?: AttachmentSourceInfo(null, "application/octet-stream", 0L)

        override suspend fun ingest(uri: Uri, id: String, info: AttachmentSourceInfo): IngestedFile? {
            started += uri.toString()
            gates[uri.toString()]?.await()
            if (uri.toString() in failing) return null
            ingested += uri.toString()
            return IngestedFile("/work/${id}_${info.fileName}", copiedSizes[uri.toString()] ?: info.sizeBytes)
        }

        override suspend fun ingest(uri: Uri, id: String, info: AttachmentSourceInfo, onProgress: (Float) -> Unit): IngestedFile? {
            progress[uri.toString()]?.let(onProgress)
            return ingest(uri, id, info)
        }

        override suspend fun ingestBytes(bytes: ByteArray, id: String, fileName: String?, mimeType: String) =
            if (bytes.isEmpty()) null else IngestedFile("/work/${id}_$fileName", bytes.size.toLong())

        override suspend fun readBytes(path: String): ByteArray? = path.toByteArray()
        override suspend fun uploadItem(path: String, fileName: String, mimeType: String): MediaUploadItem? =
            MediaUploadItem(bytes = path.toByteArray(), fileName = fileName, mimeType = mimeType)

        override suspend fun delete(paths: Collection<String>) {
            deleted += paths
        }
    }

    private class Host(
        override val scope: CoroutineScope,
    ) : ChatControllerHost {
        val errors = mutableListOf<String?>()
        override val conversationId = "c1"
        override val uiState: StateFlow<ChatUiState> = MutableStateFlow(ChatUiState(conversationId = "c1"))
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(emptyList())
        override fun reportError(message: String?) {
            errors += message
        }
    }

    private class Rig(val tray: ComposerTrayController, val ingestor: FakeIngestor, val host: Host)

    private fun TestScope.rig(online: Boolean = true): Rig {
        val ingestor = FakeIngestor()
        val tray = ComposerTrayController(RuntimeEnvironment.getApplication(), ingestor, InMemoryNetworkMonitor(online))
        var next = 0
        tray.idFactory = { "id${next++}" }
        val host = Host(this)
        tray.attach(host)
        return Rig(tray, ingestor, host)
    }

    private fun Rig.source(uri: String, name: String, mime: String): Uri {
        ingestor.infos[uri] = AttachmentSourceInfo(name, mime, 10L)
        return Uri.parse(uri)
    }

    @Test
    fun `picking three photos adds three ready pieces and sends nothing`() = runTest {
        val r = rig()

        r.tray.stageUris(listOf(r.source("content://a", "a.jpg", "image/jpeg"), r.source("content://b", "b.jpg", "image/jpeg"), r.source("content://c", "c.jpg", "image/jpeg")))
        advanceUntilIdle()

        val items = r.tray.state.value.items
        assertThat(items.map { it.fileName }).containsExactly("a.jpg", "b.jpg", "c.jpg").inOrder()
        assertThat(items.all { it.phase == PendingAttachmentPhase.Ready }).isTrue()
        assertThat(items.all { it.type == PendingAttachmentType.IMAGE }).isTrue()
    }

    @Test
    fun `a source above the upload ceiling is refused before its copy, and says why`() = runTest {
        val r = rig()
        r.ingestor.infos["content://long"] = AttachmentSourceInfo("long.mp4", "video/mp4", ComposerAttachmentLimits.MAX_UPLOAD_BYTES + 1)

        r.tray.stageUris(listOf(Uri.parse("content://long")))
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(r.ingestor.ingested).isEmpty()
        assertThat(r.host.errors.single()).contains("long.mp4")
    }

    @Test
    fun `a refused piece is announced on the tray notices, so a full conversation still shows it`() = runTest {
        val r = rig()
        r.ingestor.infos["content://long"] = AttachmentSourceInfo("long.mp4", "video/mp4", ComposerAttachmentLimits.MAX_UPLOAD_BYTES + 1)

        r.tray.notices.test {
            r.tray.stageUris(listOf(Uri.parse("content://long")))
            assertThat(awaitItem()).contains("long.mp4")
        }
    }

    @Test
    fun `a copy that turns out above the ceiling is dropped with its working file`() = runTest {
        val r = rig()
        r.ingestor.infos["content://unsized"] = AttachmentSourceInfo("unsized.mp4", "video/mp4", 0L)
        r.ingestor.copiedSizes["content://unsized"] = ComposerAttachmentLimits.MAX_UPLOAD_BYTES + 1

        r.tray.stageUris(listOf(Uri.parse("content://unsized")))
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(r.ingestor.deleted).contains("/work/id0_unsized.mp4")
        assertThat(r.host.errors.single()).contains("unsized.mp4")
    }

    @Test
    fun `a recorded file joins the tray by copy, and its source is deleted`() = runTest {
        val r = rig()
        val recorded = java.io.File.createTempFile("voice_1", ".m4a").apply { writeBytes(byteArrayOf(1, 2, 3)) }

        r.tray.stageFile(recorded, "audio/mp4")
        advanceUntilIdle()

        val item = r.tray.state.value.items.single()
        assertThat(item.type).isEqualTo(PendingAttachmentType.AUDIO)
        assertThat(item.phase).isEqualTo(PendingAttachmentPhase.Ready)
        assertThat(r.ingestor.ingested.single()).endsWith(recorded.name)
        assertThat(r.ingestor.deleted).contains(recorded.path)
    }

    @Test
    fun `a recording handed to a tray whose screen is gone is deleted, never orphaned`() = runTest {
        val r = rig()
        r.tray.detach()
        val recorded = java.io.File.createTempFile("voice_2", ".m4a").apply { writeBytes(byteArrayOf(1)) }

        r.tray.stageFile(recorded, "audio/mp4")
        advanceUntilIdle()

        assertThat(recorded.exists()).isFalse()
        assertThat(r.tray.state.value.items).isEmpty()
    }

    @Test
    fun `waiting on a capture returns once its copy is in the tray`() = runTest {
        val r = rig()

        r.tray.stageUrisAndWait(listOf(r.source("content://cam", "cam.jpg", "image/jpeg")))

        assertThat(r.tray.state.value.items.single().phase).isEqualTo(PendingAttachmentPhase.Ready)
    }

    @Test
    fun `a piece is Preparing until its copy finishes`() = runTest {
        val r = rig()
        val gate = CompletableDeferred<Unit>()
        r.ingestor.gates["content://slow"] = gate

        r.tray.state.test {
            assertThat(awaitItem().items).isEmpty()
            r.tray.stageUris(listOf(r.source("content://slow", "slow.jpg", "image/jpeg")))
            assertThat(awaitItem().items.single().phase).isEqualTo(PendingAttachmentPhase.Preparing)
            gate.complete(Unit)
            assertThat(awaitItem().items.single().phase).isEqualTo(PendingAttachmentPhase.Ready)
        }
    }

    @Test
    fun `removing a piece while it prepares never brings it back`() = runTest {
        val r = rig()
        val gate = CompletableDeferred<Unit>()
        r.ingestor.gates["content://slow"] = gate
        r.tray.stageUris(listOf(r.source("content://slow", "slow.jpg", "image/jpeg")))
        advanceUntilIdle()

        r.tray.remove("id0")
        gate.complete(Unit)
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(r.ingestor.deleted).contains("/work/id0_slow.jpg")
    }

    @Test
    fun `removing a ready piece deletes its working file`() = runTest {
        val r = rig()
        r.tray.stageUris(listOf(r.source("content://a", "a.pdf", "application/pdf")))
        advanceUntilIdle()

        r.tray.remove("id0")
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(r.ingestor.deleted).containsExactly("/work/id0_a.pdf")
    }

    @Test
    fun `the 200th piece is refused with the cap message and the first 199 stay`() = runTest {
        val r = rig()
        val uris = (0 until 200).map { r.source("content://f$it", "f$it.jpg", "image/jpeg") }

        r.tray.stageUris(uris)
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).hasSize(199)
        assertThat(r.tray.state.value.items.first().fileName).isEqualTo("f0.jpg")
        assertThat(r.host.errors).containsExactly("Limit of 199 media reached")
    }

    @Test
    fun `an unreadable file fails with its name and leaves no phantom piece`() = runTest {
        val r = rig()
        r.ingestor.failing += "content://bad"

        r.tray.stageUris(listOf(r.source("content://bad", "bad.pdf", "application/pdf")))
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(r.host.errors).containsExactly("Couldn't import bad.pdf")
    }

    @Test
    fun `an unreadable unnamed file falls back to the unnamed item label`() = runTest {
        val r = rig()
        r.ingestor.failing += "content://anon"

        r.tray.stageUris(listOf(Uri.parse("content://anon")))
        advanceUntilIdle()

        assertThat(r.host.errors).containsExactly("Couldn't import unnamed item")
    }

    @Test
    fun `replacing a piece keeps its position and purges the old file`() = runTest {
        val r = rig()
        r.tray.stageUris(listOf(r.source("content://a", "a.jpg", "image/jpeg"), r.source("content://b", "b.jpg", "image/jpeg")))
        advanceUntilIdle()

        r.tray.replace("id0", byteArrayOf(1, 2, 3), "a-edited.jpg", "image/jpeg")
        advanceUntilIdle()

        val items = r.tray.state.value.items
        assertThat(items.map { it.id }).containsExactly("id0", "id1").inOrder()
        assertThat(items.first().fileName).isEqualTo("a-edited.jpg")
        assertThat(items.first().localPath).contains("a-edited.jpg")
        assertThat(r.ingestor.deleted).contains("/work/id0_a.jpg")
    }

    @Test
    fun `replacing a video by its rendered file keeps its position, copies it and deletes the rendered source`() = runTest {
        val r = rig()
        r.tray.stageUris(listOf(r.source("content://v", "v.mp4", "video/mp4"), r.source("content://b", "b.jpg", "image/jpeg")))
        advanceUntilIdle()
        val rendered = java.io.File.createTempFile("video_retouche", ".mp4").apply { writeBytes(byteArrayOf(4, 5, 6)) }

        r.tray.replaceFile("id0", rendered, "video/mp4")
        advanceUntilIdle()

        val items = r.tray.state.value.items
        assertThat(items.map { it.id }).containsExactly("id0", "id1").inOrder()
        assertThat(items.first().type).isEqualTo(PendingAttachmentType.VIDEO)
        assertThat(items.first().localPath).contains(rendered.name)
        assertThat(r.ingestor.deleted).containsAtLeast("/work/id0_v.mp4", rendered.path)
    }

    @Test
    fun `a rendered video for a piece that already left is deleted, never orphaned`() = runTest {
        val r = rig()
        val rendered = java.io.File.createTempFile("video_retouche", ".mp4").apply { writeBytes(byteArrayOf(4)) }

        r.tray.replaceFile("gone", rendered, "video/mp4")
        advanceUntilIdle()

        assertThat(rendered.exists()).isFalse()
        assertThat(r.tray.state.value.items).isEmpty()
    }

    @Test
    fun `replacing a piece that already left is ignored and its new file is discarded`() = runTest {
        val r = rig()
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        advanceUntilIdle()
        r.tray.remove("id0")

        r.tray.replace("id0", byteArrayOf(2), "b.jpg", "image/jpeg")
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).isEmpty()
    }

    @Test
    fun `taking the tray for a send hands every piece over once and empties it`() = runTest {
        val r = rig()
        r.tray.stageBytes(byteArrayOf(1), "a.jpg", "image/jpeg")
        advanceUntilIdle()

        val batch = r.tray.takeForSend()

        assertThat(batch!!.items.map { it.fileName }).containsExactly("a.jpg")
        assertThat(batch.filesToDelete).containsExactly("/work/id0_a.jpg")
        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(r.tray.takeForSend()).isNull()
    }

    @Test
    fun `the tray refuses to be taken while a piece is still preparing`() = runTest {
        val r = rig()
        val gate = CompletableDeferred<Unit>()
        r.ingestor.gates["content://slow"] = gate
        r.tray.stageUris(listOf(r.source("content://slow", "slow.jpg", "image/jpeg")))
        advanceUntilIdle()

        assertThat(r.tray.takeForSend()).isNull()
        assertThat(r.tray.state.value.items).hasSize(1)
        gate.complete(Unit)
        advanceUntilIdle()
    }

    @Test
    fun `an empty byte pick stages nothing`() = runTest {
        val r = rig()

        r.tray.stageBytes(ByteArray(0), "x.jpg", "image/jpeg")
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).isEmpty()
    }

    @Test
    fun `une pièce garde l'élément du panneau dont elle vient, une fois seulement, retouche comprise`() = runTest {
        val r = rig()

        r.tray.stageFile(java.io.File("/tmp/Contrat.pdf"), "application/pdf", "Contrat.pdf", sourceKey = "attachment:contrat")
        r.tray.stageFile(java.io.File("/tmp/Contrat.pdf"), "application/pdf", "Contrat.pdf", sourceKey = "attachment:contrat")
        advanceUntilIdle()
        r.tray.replace(r.tray.state.value.items.single().id, byteArrayOf(1), "Contrat.pdf", "application/pdf")
        advanceUntilIdle()

        assertThat(r.tray.state.value.items.map { it.sourceKey }).containsExactly("attachment:contrat")
    }

    private fun Rig.startKernelPiece(id: String = "k1") = tray.receive(KernelPickEvent.Started(id, "photo.jpg", "image/jpeg", byteArrayOf(9)))

    private fun Rig.deliverKernelPiece(bytes: ByteArray, id: String = "k1") =
        tray.receive(KernelPickEvent.Delivered(id, bytes, "photo.jpg", "image/jpeg", byteArrayOf(9)))

    @Test
    fun `a Kernel piece holds its place at once, then its content stays in memory and never in a working file`() = runTest {
        val r = rig()

        r.startKernelPiece()
        assertThat(r.tray.state.value.hasPreparing).isTrue()
        assertThat(r.tray.takeForSend()).isNull()

        r.deliverKernelPiece(byteArrayOf(1, 2, 3))
        advanceUntilIdle()

        val item = r.tray.state.value.items.single()
        assertThat(item.phase).isEqualTo(PendingAttachmentPhase.Ready)
        assertThat(item.sizeBytes).isEqualTo(3L)
        assertThat(item.localPath).isNull()
        assertThat(item.thumbnailPath).isNull()
        assertThat(r.ingestor.ingested).isEmpty()
        assertThat(item.toString()).doesNotContain("[1, 2, 3]")
    }

    @Test
    fun `a Kernel piece sent leaves from memory, and its bytes are wiped once sealed`() = runTest {
        val r = rig()
        val plain = byteArrayOf(1, 2, 3)
        r.startKernelPiece()
        r.deliverKernelPiece(plain)

        val batch = requireNotNull(r.tray.takeForSend())
        val upload = requireNotNull(r.tray.uploadItem(batch.items.single(), "photo.jpg", "image/jpeg"))
        assertThat(upload.sizeBytes).isEqualTo(3L)
        assertThat(upload.memoryOnly).isTrue()
        assertThat(plain).isEqualTo(byteArrayOf(1, 2, 3))

        r.tray.release(batch)
        assertThat(plain).isEqualTo(ByteArray(3))
        assertThat(batch.items.single().held?.readThumbnail { it.toList() }).isNull()
    }

    @Test
    fun `a Kernel piece removed while it arrives never comes back, and what arrives is wiped`() = runTest {
        val r = rig()
        val plain = byteArrayOf(1, 2, 3)
        r.startKernelPiece()

        r.tray.remove("k1")
        r.deliverKernelPiece(plain)

        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(plain).isEqualTo(ByteArray(3))
    }

    @Test
    fun `a Kernel reading that stops removes its tile`() = runTest {
        val r = rig()
        r.startKernelPiece()

        r.tray.receive(KernelPickEvent.Failed("k1"))

        assertThat(r.tray.state.value.items).isEmpty()
    }

    @Test
    fun `leaving the conversation wipes the Kernel pieces and keeps the others`() = runTest {
        val r = rig()
        val plain = byteArrayOf(1, 2, 3)
        r.tray.stageBytes(byteArrayOf(4), "a.jpg", "image/jpeg")
        advanceUntilIdle()
        r.startKernelPiece()
        r.deliverKernelPiece(plain)

        r.tray.detach()

        assertThat(plain).isEqualTo(ByteArray(3))
        assertThat(r.tray.state.value.items.map { it.fileName }).containsExactly("a.jpg")
    }

    @Test
    fun `offline, a Kernel piece refuses to leave, says so and stays in the tray`() = runTest {
        val r = rig(online = false)
        r.tray.stageBytes(byteArrayOf(4), "a.jpg", "image/jpeg")
        advanceUntilIdle()
        assertThat(r.tray.heldMayLeave()).isTrue()

        r.startKernelPiece()
        r.deliverKernelPiece(byteArrayOf(1))

        assertThat(r.tray.heldMayLeave()).isFalse()
        assertThat(r.host.errors.single()).contains("Kernel")
        assertThat(r.tray.state.value.items).hasSize(2)
    }

    @Test
    fun `a Kernel piece shows its picture and its share at once, and its share never goes back`() = runTest {
        val r = rig()

        r.startKernelPiece()
        assertThat(r.tray.state.value.items.single().held?.readThumbnail { it.toList() }).containsExactly(9.toByte())
        assertThat(r.tray.state.value.items.single().progress).isEqualTo(0f)

        r.tray.receive(KernelPickEvent.Progressed("k1", 0.45))
        r.tray.receive(KernelPickEvent.Progressed("k1", 0.30))
        assertThat(r.tray.state.value.items.single().progress).isWithin(0.001f).of(0.45f)
    }

    @Test
    fun `a photo of the library shows itself and its share while it is copied`() = runTest {
        val r = rig()
        val uri = r.source("content://a", "a.jpg", "image/jpeg")
        r.ingestor.progress["content://a"] = 0.6f
        r.ingestor.gates["content://a"] = CompletableDeferred()

        r.tray.stageUris(listOf(uri))
        advanceUntilIdle()

        val item = r.tray.state.value.items.single()
        assertThat(item.phase).isEqualTo(PendingAttachmentPhase.Preparing)
        assertThat(item.sourceUri).isEqualTo("content://a")
        assertThat(item.progress).isWithin(0.001f).of(0.6f)
        r.ingestor.gates.getValue("content://a").complete(Unit)
    }

    @Test
    fun `a video says where its picture is read while it is copied, a document does not`() = runTest {
        val r = rig()
        val video = r.source("content://v", "v.mp4", "video/mp4")
        val document = r.source("content://d", "d.pdf", "application/pdf")
        r.ingestor.gates["content://v"] = CompletableDeferred()
        r.ingestor.gates["content://d"] = CompletableDeferred()

        r.tray.stageUris(listOf(video, document))
        advanceUntilIdle()

        assertThat(r.tray.state.value.items.map { it.sourceUri }).containsExactly("content://v", null).inOrder()
        r.ingestor.gates.values.forEach { it.complete(Unit) }
    }

    @Test
    fun `every tile appears at once and three copies run at a time`() = runTest {
        val r = rig()
        val uris = (1..5).map { r.source("content://$it", "$it.jpg", "image/jpeg") }
        (1..5).forEach { r.ingestor.gates["content://$it"] = CompletableDeferred() }

        r.tray.stageUris(uris)
        advanceUntilIdle()
        assertThat(r.tray.state.value.items).hasSize(5)
        assertThat(r.ingestor.started).containsExactly("content://1", "content://2", "content://3")

        r.ingestor.gates.getValue("content://1").complete(Unit)
        advanceUntilIdle()
        assertThat(r.ingestor.started).contains("content://4")
        assertThat(r.ingestor.started).doesNotContain("content://5")
        r.ingestor.gates.values.forEach { it.complete(Unit) }
    }

    @Test
    fun `a pasted media shows its tile before its copy, is born pasted, and takes the announced type when its provider says none`() = runTest {
        val r = rig()
        val gif = r.source("content://keyboard/1", "1", "application/octet-stream")
        r.ingestor.gates["content://keyboard/1"] = CompletableDeferred()

        r.tray.stagePasted(listOf(gif), "image/gif")
        advanceUntilIdle()

        val item = r.tray.state.value.items.single()
        assertThat(item.phase).isEqualTo(PendingAttachmentPhase.Preparing)
        assertThat(item.origin).isEqualTo(ContentOrigin.PASTED)
        assertThat(item.mimeType).isEqualTo("image/gif")
        r.ingestor.gates.values.forEach { it.complete(Unit) }
    }

    @Test
    fun `a pasted media above the ceiling is refused by its name before any copy, and the others arrive`() = runTest {
        val r = rig()
        r.ingestor.infos["content://long"] = AttachmentSourceInfo("long.mp4", "video/mp4", ComposerAttachmentLimits.MAX_UPLOAD_BYTES + 1)

        r.tray.stagePasted(listOf(Uri.parse("content://long"), r.source("content://a", "a.jpg", "image/jpeg")), "video/mp4")
        advanceUntilIdle()

        assertThat(r.ingestor.ingested).containsExactly("content://a")
        assertThat(r.tray.state.value.items.map { it.fileName }).containsExactly("a.jpg")
        assertThat(r.host.errors.single()).contains("long.mp4")
    }
}
