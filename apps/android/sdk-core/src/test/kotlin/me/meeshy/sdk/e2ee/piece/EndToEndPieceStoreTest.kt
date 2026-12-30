package me.meeshy.sdk.e2ee.piece

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.io.IOException
import me.meeshy.core.e2ee.attachment.E2eeAttachmentCipher
import me.meeshy.core.kernel.keep.KernelKeepAddress
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** #13047 — un blob reste chiffré sur le disque, ne se rend qu'une fois vérifié, et part avec le clair de son message. */
class EndToEndPieceStoreTest {
    @get:Rule val folder = TemporaryFolder()

    private val server = MockWebServer().apply { start() }
    private val clear = "Le plan de la réunion, en clair. ".repeat(40).toByteArray()
    private val sealed = E2eeAttachmentCipher.seal(clear)
    private val blobId = "0123456789abcdef01234567"
    private val directory: File by lazy { File(folder.root, "pieces") }

    @After fun stop() = server.shutdown()

    private fun store(capacity: Long = 1L shl 30) =
        EndToEndPieceStore(directory, "test.pieces", { server.url("/api/v1/").toString() }, { OkHttpClient() }, capacity)

    private fun serve(bytes: ByteArray) = server.enqueue(MockResponse().setBody(Buffer().write(bytes)))

    private fun EndToEndPieceStore.token(piece: E2eeAttachmentCipher.Sealed = sealed): String =
        requireNotNull(addressOf(blobId, "text/plain", "plan.txt", piece.secret)).substringAfterLast('/')

    private fun files() = directory.walkTopDown().filter { it.isFile }.toList()

    @Test
    fun aPiece_opensInMemory_andOnlyItsCipherIsKept() {
        serve(sealed.blob)
        val store = store()
        val token = store.token()

        assertThat(store.open(token).use { it.readAll() }).isEqualTo(clear)
        assertThat(store.open(token).use { it.readAll() }).isEqualTo(clear)

        assertThat(server.requestCount).isEqualTo(1)
        assertThat(server.takeRequest().path).isEqualTo("/api/v1/attachments/$blobId")
        assertThat(files().single().readBytes()).isEqualTo(sealed.blob)
        assertThat(files().single().name).isEqualTo(token)
        assertThat(store.facts(token)).isEqualTo(EndToEndPieceFacts("text/plain", "plan.txt", clear.size.toLong()))
    }

    @Test
    fun anAlteredBlob_rendersNothing_andLeavesTheDisk() {
        serve(sealed.blob.copyOf().also { it[40] = (it[40] + 1).toByte() })
        val store = store()
        assertThrows(IOException::class.java) { store.open(store.token()) }
        assertThat(files()).isEmpty()
    }

    @Test
    fun aBlobOfAnotherSize_orARefusal_keepsNothing() {
        val store = store()
        serve(sealed.blob + ByteArray(1))
        assertThrows(IOException::class.java) { store.open(store.token()) }
        server.enqueue(MockResponse().setChunkedBody(Buffer().write(sealed.blob + ByteArray(9)), 512))
        assertThrows(IOException::class.java) { store.open(store.token()) }
        server.enqueue(MockResponse().setResponseCode(404))
        assertThrows(IOException::class.java) { store.open(store.token()) }
        assertThat(files()).isEmpty()
    }

    @Test
    fun aForgottenPiece_hasNeitherKeyNorBlob() {
        serve(sealed.blob)
        val store = store()
        val token = store.token()
        store.open(token).close()

        store.forget(listOf(sealed.secret))

        assertThat(files()).isEmpty()
        assertThat(store.facts(token)).isNull()
        assertThrows(IOException::class.java) { store.open(token) }
    }

    @Test
    fun aDeviceShortOfRoom_dropsTheLeastRecentlyRead() {
        val other = E2eeAttachmentCipher.seal(ByteArray(900) { 7 })
        val store = store(capacity = sealed.blob.size + 10L)
        serve(sealed.blob)
        serve(other.blob)
        store.open(store.token()).close()
        store.open(store.token(other)).close()
        assertThat(files().map { it.name }).containsExactly(store.token(other))
    }

    @Test
    fun anIdentifierThatIsNotTheServers_hasNoAddress() {
        assertThat(store().addressOf("../users/me", "image/png", null, sealed.secret)).isNull()
    }

    /** #24618 : le Kernel reconnaît l'adresse que l'application remet en vrai, sans dépendre de ce magasin. */
    @Test
    fun anAddressOfThisStore_isTheOneTheKernelReads() {
        val authority = "me.meeshy.app" + EndToEndPieceStore.AUTHORITY_SUFFIX
        val store = EndToEndPieceStore(directory, authority, { server.url("/api/v1/").toString() }, { OkHttpClient() })
        val address = requireNotNull(store.addressOf(blobId, "image/png", null, sealed.secret))

        assertThat(KernelKeepAddress.isOpenedPiece(address)).isTrue()
    }
}
