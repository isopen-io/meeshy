package me.meeshy.app.chat

import java.io.Closeable
import java.io.File
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import me.meeshy.sdk.media.MediaCacheDirs
import me.meeshy.sdk.media.MediaFetcher
import me.meeshy.sdk.media.MediaFileDownloader
import me.meeshy.sdk.media.TypedMediaCache
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import okio.Buffer

/** Le vrai chemin d'un fichier reçu, du réseau au cache de l'appareil ; seule la passerelle est de poche. */
internal class FileTransferRig(cacheRoot: File) : Closeable {
    val server = MockWebServer()
    val files = TypedMediaCache(MediaCacheDirs(cacheRoot, cacheRoot))
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val media = MediaFetcher(files, MediaFileDownloader(OkHttpClient()), scope)

    fun url(name: String): String = server.url("/api/v1/attachments/file/$name").toString()

    fun serve(bytes: ByteArray, cacheControl: String = "private, max-age=31536000") = server.enqueue(whole(bytes, cacheControl))

    /** La connexion tombe au milieu du fichier. */
    fun cut(bytes: ByteArray) =
        server.enqueue(whole(bytes).setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY))

    /** Le fichier arrive assez lentement pour qu'on l'abandonne en route. */
    fun serveSlowly(bytes: ByteArray) = server.enqueue(whole(bytes).throttleBody(20_000, 100, TimeUnit.MILLISECONDS))

    fun serveRest(bytes: ByteArray, from: Int) = server.enqueue(
        whole(bytes.copyOfRange(from, bytes.size)).setResponseCode(206).setHeader("Content-Range", "bytes $from-${bytes.size - 1}/${bytes.size}"),
    )

    fun refuse(status: Int) = server.enqueue(MockResponse().setResponseCode(status))

    private fun whole(bytes: ByteArray, cacheControl: String = "private, max-age=31536000") = MockResponse()
        .setHeader("ETag", "\"v1\"")
        .setHeader("Accept-Ranges", "bytes")
        .setHeader("Cache-Control", cacheControl)
        .setBody(Buffer().write(bytes))

    override fun close() {
        scope.cancel()
        runCatching { server.shutdown() }
    }
}
