package me.meeshy.app.chat

import android.net.Uri
import com.google.common.truth.Truth.assertThat
import java.io.File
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
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.ParticipantPermissions
import me.meeshy.sdk.model.guest.GuestAttachmentAllowance
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * #13531 — toute entrée de pièce du composeur (fichier, galerie, caméra, collage, glisser-déposer, partage vers le fil,
 * vocal) passe par le plateau : c'est LUI qui applique la loi `GuestAttachmentAllowance` d'un invité restreint, et une
 * pièce refusée est nommée sans quitter le composeur, comme la feuille de l'invité.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ComposerTrayGuestAllowanceTest {

    private class FakeIngestor : AttachmentIngesting {
        val infos = mutableMapOf<String, AttachmentSourceInfo>()
        val copiedSizes = mutableMapOf<String, Long>()
        val ingested = mutableListOf<String>()
        val deleted = mutableListOf<String>()

        override suspend fun describe(uri: Uri): AttachmentSourceInfo =
            infos[uri.toString()] ?: AttachmentSourceInfo(null, "application/octet-stream", 0L)

        override suspend fun ingest(uri: Uri, id: String, info: AttachmentSourceInfo): IngestedFile {
            ingested += uri.toString()
            return IngestedFile("/work/${id}_${info.fileName}", copiedSizes[uri.toString()] ?: info.sizeBytes)
        }

        override suspend fun ingestBytes(bytes: ByteArray, id: String, fileName: String?, mimeType: String): IngestedFile {
            ingested += "bytes:$fileName"
            return IngestedFile("/work/${id}_$fileName", bytes.size.toLong())
        }

        override suspend fun readBytes(path: String): ByteArray? = null
        override suspend fun uploadItem(path: String, fileName: String, mimeType: String): MediaUploadItem? = null
        override suspend fun delete(paths: Collection<String>) {
            deleted += paths
        }
    }

    private class Host(override val scope: CoroutineScope, kinds: List<String>?) : ChatControllerHost {
        val errors = mutableListOf<String?>()
        override val conversationId = "c1"
        override val uiState: StateFlow<ChatUiState> = MutableStateFlow(
            ChatUiState(
                conversationId = "c1",
                composerPermissions = kinds?.let { ParticipantPermissions.defaultUser.copy(allowedAttachmentKinds = it) },
            ),
        )
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(emptyList())
        override fun reportError(message: String?) {
            errors += message
        }
    }

    private class Rig(val tray: ComposerTrayController, val ingestor: FakeIngestor, val host: Host)

    private fun TestScope.rig(kinds: List<String>?): Rig {
        val ingestor = FakeIngestor()
        val tray = ComposerTrayController(RuntimeEnvironment.getApplication(), ingestor)
        var next = 0
        tray.idFactory = { "id${next++}" }
        val host = Host(this, kinds)
        tray.attach(host)
        return Rig(tray, ingestor, host)
    }

    private fun Rig.source(uri: String, name: String?, mime: String, size: Long = 10L): Uri {
        ingestor.infos[uri] = AttachmentSourceInfo(name, mime, size)
        return Uri.parse(uri)
    }

    @Test
    fun `a guest of a text and audio link cannot stage a photo picked, captured or dropped, and is told why`() = runTest {
        val r = rig(listOf("text", "audio"))

        r.tray.stageUris(listOf(r.source("content://photo", "IMG_1.jpg", "image/jpeg")))
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(r.ingestor.ingested).isEmpty()
        assertThat(r.host.errors.single()).contains("IMG_1.jpg")
    }

    @Test
    fun `a captured photo waited on by the camera is refused the same way`() = runTest {
        val r = rig(listOf("text", "audio"))

        r.tray.stageUrisAndWait(listOf(r.source("content://camera", "capture.jpg", "image/jpeg")))

        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(r.host.errors.single()).contains("capture.jpg")
    }

    @Test
    fun `an allowed family still joins the tray of a restricted guest`() = runTest {
        val r = rig(listOf("text", "audio"))

        r.tray.stageUris(listOf(r.source("content://note", "note.txt", "text/plain"), r.source("content://pic", "pic.png", "image/png")))
        advanceUntilIdle()

        assertThat(r.tray.state.value.items.map { it.fileName }).containsExactly("note.txt")
        assertThat(r.host.errors.single()).contains("pic.png")
    }

    @Test
    fun `a pasted image handed as a file is refused and its working copy deleted`() = runTest {
        val r = rig(listOf("text", "audio"))
        val pasted = File.createTempFile("paste-", ".png")

        r.tray.stageFile(pasted, "image/png", pasted.name)
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(r.ingestor.ingested).isEmpty()
        assertThat(r.ingestor.deleted).contains(pasted.path)
        assertThat(r.host.errors.single()).contains(pasted.name)
    }

    @Test
    fun `an in-memory capture outside the families is refused before any copy`() = runTest {
        val r = rig(listOf("audio"))

        r.tray.stageBytes(byteArrayOf(1, 2, 3), "shot.jpg", "image/jpeg")
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(r.ingestor.ingested).isEmpty()
        assertThat(r.host.errors.single()).contains("shot.jpg")
    }

    @Test
    fun `a copy that turns out above the guest ceiling is dropped with its working file`() = runTest {
        val r = rig(listOf("text", "audio"))
        val uri = r.source("content://voice", "voice.m4a", "audio/mp4", size = 0L)
        r.ingestor.copiedSizes["content://voice"] = GuestAttachmentAllowance.MAX_BYTES + 1

        r.tray.stageUris(listOf(uri))
        advanceUntilIdle()

        assertThat(r.tray.state.value.items).isEmpty()
        assertThat(r.ingestor.deleted.any { it.endsWith("voice.m4a") }).isTrue()
        assertThat(r.host.errors.single()).contains("voice.m4a")
    }

    @Test
    fun `a member's tray is never screened by families`() = runTest {
        val r = rig(kinds = null)

        r.tray.stageUris(listOf(r.source("content://photo", "IMG_1.jpg", "image/jpeg")))
        advanceUntilIdle()

        assertThat(r.tray.state.value.items.map { it.fileName }).containsExactly("IMG_1.jpg")
        assertThat(r.host.errors).isEmpty()
    }
}
