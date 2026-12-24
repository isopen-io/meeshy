package me.meeshy.sdk.e2ee.piece

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.attachment.E2eeAttachmentCipher
import me.meeshy.core.e2ee.content.E2eeAttachmentKind
import me.meeshy.core.e2ee.content.E2eeAttachmentTranscript
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** #26305 — une pièce recopiée vers une conversation chiffrée ne touche le disque et le réseau que chiffrée. */
class EndToEndPieceSealingTest {
    @get:Rule val folder = TemporaryFolder()

    private val clear = "Le plan de la réunion, en clair. ".repeat(4_000).toByteArray()
    private val directory: File by lazy { File(folder.root, "outgoing") }
    private val blobs = mutableListOf<ByteArray>()

    private fun sealing(refuseAt: Int = Int.MAX_VALUE) = EndToEndPieceSealing(
        directory,
        { blob, digest ->
            if (blobs.size == refuseAt) throw IOException("offline")
            assertThat(java.security.MessageDigest.getInstance("SHA-256").digest(blob.readBytes())).isEqualTo(digest)
            blobs += blob.readBytes()
            "0123456789abcdef0123456${blobs.size}"
        },
        Dispatchers.Unconfined,
    )

    private fun piece(poster: ByteArray? = null) = SealablePiece(
        contentType = "video/mp4", fileName = "plan.mp4", width = 1920, height = 1080, durationMs = 12_000,
        transcript = E2eeAttachmentTranscript("fr", "bonjour"),
        poster = poster?.let { SealablePoster("image/jpeg") { it.inputStream() } },
    ) { clear.inputStream() }

    @Test
    fun aPiece_leavesOnlyAsCipher_andItsPointerReopensIt() = runTest {
        val pointer = sealing().seal(listOf(piece())).single()

        val secret = requireNotNull(pointer.secret)
        assertThat(E2eeAttachmentCipher.open(blobs.single(), secret)).isEqualTo(clear)
        assertThat(String(blobs.single(), Charsets.ISO_8859_1)).doesNotContain("Le plan")
        assertThat(pointer.isReadable).isTrue()
        assertThat(pointer.kind).isEqualTo(E2eeAttachmentKind.VIDEO)
        assertThat(listOf(pointer.fileName, pointer.width, pointer.height, pointer.durationMs)).containsExactly("plan.mp4", 1920L, 1080L, 12_000L).inOrder()
        assertThat(pointer.transcript?.text).isEqualTo("bonjour")
        assertThat(directory.listFiles().orEmpty()).isEmpty()
    }

    @Test
    fun aPoster_isAnotherBlob_underItsOwnKey() = runTest {
        val poster = ByteArray(900) { it.toByte() }

        val pointer = sealing().seal(listOf(piece(poster))).single()

        val thumbnail = requireNotNull(pointer.thumbnail)
        assertThat(pointer.blobIds).hasSize(2)
        assertThat(thumbnail.key).isNotEqualTo(pointer.key)
        assertThat(E2eeAttachmentCipher.open(blobs[1], requireNotNull(thumbnail.secret))).isEqualTo(poster)
    }

    @Test
    fun aRefusedDeposit_rendersNoPointer_andLeavesNothingOnTheDisk() = runTest {
        val failure = runCatching { sealing(refuseAt = 1).seal(listOf(piece(), piece())) }.exceptionOrNull()

        assertThat(failure).isInstanceOf(IOException::class.java)
        assertThat(directory.listFiles().orEmpty()).isEmpty()
    }

    @Test
    fun anOpenedPiece_isReadFromAnyOffset_asManyTimesAsAsked() {
        val sealed = E2eeAttachmentCipher.seal(clear)
        val blob = folder.newFile().apply { writeBytes(sealed.blob) }
        val source = OpenedPieceUpload(clear.size.toLong()) { E2eeAttachmentCipher.reader(blob, sealed.secret) }

        assertThat(source.open().use { it.readBytes() }).isEqualTo(clear)
        assertThat(source.open(70_001L).use { it.readBytes() }).isEqualTo(clear.copyOfRange(70_001, clear.size))
        assertThat(source.open(clear.size.toLong()).use { it.read() }).isEqualTo(-1)
    }
}
