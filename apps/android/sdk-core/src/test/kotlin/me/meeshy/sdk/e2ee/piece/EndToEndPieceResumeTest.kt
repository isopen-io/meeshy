package me.meeshy.sdk.e2ee.piece

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import me.meeshy.core.e2ee.attachment.E2eeAttachmentCipher
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * #26870 — une pièce chiffrée coupée reprend là où elle s'était arrêtée, même après une relance de l'app ; elle ne se lit
 * qu'entière et vérifiée. Jumeau de `ResumedBlobDownloadTests` (iOS).
 */
class EndToEndPieceResumeTest {
    @get:Rule val folder = TemporaryFolder()

    private val clear = ByteArray(300_000) { (it % 251).toByte() }
    private val sealed = E2eeAttachmentCipher.seal(clear)
    private val blobId = "0123456789abcdef01234567"
    private val directory: File by lazy { File(folder.root, "pieces") }

    /** Honore `Range` et `If-Range` comme la passerelle, et coupe au milieu de ce qu'il sert quand [cuts]. */
    private inner class BlobServer : Dispatcher() {
        @Volatile var blob = sealed.blob
        @Volatile var etag: String? = "\"v1\""
        @Volatile var comparedEtag: String? = null
        @Volatile var cacheControl = "private, max-age=31536000"
        @Volatile var status: Int? = null
        @Volatile var cuts = false
        val ranges = CopyOnWriteArrayList<String?>()

        override fun dispatch(request: RecordedRequest): MockResponse {
            ranges += request.getHeader("Range")
            status?.let { return MockResponse().setResponseCode(it) }
            val honoured = request.getHeader("Range")?.takeIf { request.getHeader("If-Range") == (comparedEtag ?: etag) }
            val start = honoured?.removePrefix("bytes=")?.substringBefore('-')?.toInt() ?: 0
            val response = MockResponse().setResponseCode(if (honoured == null) 200 else 206)
                .setHeader("Accept-Ranges", "bytes")
                .setHeader("Cache-Control", cacheControl)
                .setBody(Buffer().write(blob.copyOfRange(start, blob.size)))
            etag?.let { response.setHeader("ETag", it) }
            if (honoured != null) response.setHeader("Content-Range", "bytes $start-${blob.size - 1}/${blob.size}")
            if (cuts) response.setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY)
            return response
        }
    }

    private val blobs = BlobServer()
    private val server = MockWebServer().apply { dispatcher = blobs; start() }

    @After fun stop() = server.shutdown()

    /** Deux magasins faits ici partagent leur dossier : le second est l'app relancée. */
    private fun store(client: OkHttpClient = OkHttpClient(), capacity: Long = 1L shl 30) =
        EndToEndPieceStore(directory, "test.pieces", { server.url("/api/v1/").toString() }, { client }, capacity)

    private fun EndToEndPieceStore.token(piece: E2eeAttachmentCipher.Sealed = sealed): String =
        requireNotNull(addressOf(blobId, "video/mp4", "film.mp4", piece.secret)).substringAfterLast('/')

    private fun EndToEndPieceStore.read(): ByteArray = open(token()).use { it.readAll() }

    private fun EndToEndPieceStore.cut() {
        blobs.cuts = true
        assertThrows(IOException::class.java) { open(token()) }
        blobs.cuts = false
    }

    private fun files(): List<File> = directory.walkTopDown().filter { it.isFile }.toList()

    private fun begun(): File = files().single { !it.name.endsWith(".note") }

    @Test
    fun aCutPiece_asksOnlyForWhatIsMissing_evenAfterARelaunch() {
        store().cut()
        val received = begun().length()
        assertThat(received).isIn(1L until sealed.blob.size.toLong())

        assertThat(store().read()).isEqualTo(clear)

        assertThat(blobs.ranges).containsExactly(null, "bytes=$received-").inOrder()
        assertThat(files().single().readBytes()).isEqualTo(sealed.blob)
    }

    @Test
    fun severalCuts_addUp() {
        store().cut()
        val first = begun().length()
        store().cut()
        assertThat(begun().length()).isGreaterThan(first)

        assertThat(store().read()).isEqualTo(clear)
    }

    @Test
    fun aBegunPiece_isNeverRead_andAnAttemptOffline_keepsIt() {
        store().cut()
        val received = begun().length()
        val offline = OkHttpClient.Builder().addInterceptor(Interceptor { throw IOException("offline") }).build()

        assertThrows(IOException::class.java) { store(offline).read() }
        assertThat(begun().length()).isEqualTo(received)

        blobs.status = 503
        assertThrows(IOException::class.java) { store().read() }
        assertThat(begun().length()).isEqualTo(received)
    }

    @Test
    fun aRecalledPiece_losesItsStart() {
        store().cut()
        blobs.status = 404
        assertThrows(IOException::class.java) { store().read() }
        assertThat(files()).isEmpty()
    }

    @Test
    fun anotherVersion_startsOver_withoutMixing() {
        store().cut()
        blobs.etag = "\"v2\""
        assertThat(store().read()).isEqualTo(clear)
        assertThat(blobs.ranges).hasSize(2)
    }

    /** Un serveur qui compare mal `If-Range` sert la suite d'une autre version : refusée, tout repart. */
    @Test
    fun aContinuationThatNamesAnotherVersion_isRefused_andForgotten() {
        store().cut()
        blobs.comparedEtag = "\"v1\""
        blobs.etag = "\"v2\""
        assertThrows(IOException::class.java) { store().read() }
        assertThat(files()).isEmpty()

        assertThat(store().read()).isEqualTo(clear)
        assertThat(blobs.ranges.last()).isNull()
    }

    @Test
    fun withoutAStrongValidator_orWithoutTheRightToKeep_aCutLeavesNothing() {
        blobs.etag = null
        store().cut()
        assertThat(files()).isEmpty()

        blobs.etag = "\"v1\""
        blobs.cacheControl = "no-store"
        store().cut()
        assertThat(files()).isEmpty()
    }

    @Test
    fun anErasedMessage_takesTheStartOfItsPiece_andSoDoesAnotherAccount() {
        store().also { it.cut() }.forget(listOf(sealed.secret))
        assertThat(files()).isEmpty()

        store().also { it.cut() }.forgetAll()
        assertThat(files()).isEmpty()
    }

    /** Effacé pendant qu'il descend : le blob n'atterrit pas après l'effacement. */
    @Test
    fun aMessageErasedDuringTheDownload_leavesNothing() {
        lateinit var store: EndToEndPieceStore
        val erasing = OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
            chain.proceed(chain.request()).also { store.forget(listOf(sealed.secret)) }
        }).build()
        store = store(erasing)

        assertThrows(IOException::class.java) { store.read() }

        assertThat(files()).isEmpty()
    }

    @Test
    fun aDeviceShortOfRoom_dropsTheOldestStartFirst() {
        store().cut()
        begun().setLastModified(1_000)
        val other = E2eeAttachmentCipher.seal(ByteArray(900) { 7 })
        blobs.blob = other.blob
        val small = store(capacity = other.blob.size + 10L)

        small.open(small.token(other)).close()

        assertThat(files().map { it.name }).containsExactly(small.token(other))
    }
}
