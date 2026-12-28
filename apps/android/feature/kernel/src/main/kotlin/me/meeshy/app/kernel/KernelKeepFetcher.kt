package me.meeshy.app.kernel

import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection.HTTP_CLIENT_TIMEOUT
import java.net.HttpURLConnection.HTTP_INTERNAL_ERROR
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.keep.KernelKeepAddress
import me.meeshy.core.kernel.keep.KernelKeepIncoming
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.keep.KernelSharedText
import me.meeshy.sdk.net.HttpClientContributor
import me.meeshy.sdk.net.MediaHttpClient
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

/** Ce que la lecture d'un média rend : ses octets EN MÉMOIRE, ou pourquoi la garde ne part pas. */
sealed interface KernelKeepFetch {
    class Read(val source: KernelPlainSource) : KernelKeepFetch {
        constructor(bytes: ByteArray) : this(KernelPlainSource.of(bytes))
    }

    data class Refused(val reason: KernelKeepRefusal) : KernelKeepFetch
}

/** Lit le média qu'un hôte montre en clair, en mémoire seulement : rien de lui ne touche le disque avant le chiffrement. */
fun interface KernelKeepFetching {
    suspend fun fetch(request: KernelKeepRequest): KernelKeepFetch

    /** Ce média s'il est DÉJÀ sur l'appareil, sans rien demander au réseau ; `null` : il n'y est pas. */
    suspend fun onDevice(request: KernelKeepRequest): KernelPlainSource? = null
}

/**
 * Ce que le TAS de l'appareil tient encore pour une garde (relecture de #24445) : la borne du Kernel (100 Mio) ne dit rien
 * d'un appareil au tas de 192 Mio. Le clair, puis de quoi le sceller part par part et dessiner la feuille : la garde ne
 * prend qu'un tiers de ce qui reste libre, mesuré une fois au départ de chaque lecture.
 */
object KernelKeepHeap {
    private const val SHARE = 3L

    fun budget(max: Long, used: Long): Long = (max - used).coerceAtLeast(0L) / SHARE

    fun budget(runtime: Runtime = Runtime.getRuntime()): Long =
        budget(max = runtime.maxMemory(), used = runtime.totalMemory() - runtime.freeMemory())

    /**
     * La borne d'une lecture : celle du Kernel d'abord, puis celle du tas — qui se dit à part ([KernelKeepRefusal.DEVICE_MEMORY]) :
     * un fichier que le Kernel accepte ne se dit jamais « trop volumineux pour le Kernel » parce que ce téléphone manque de place.
     */
    fun refusal(budget: Long = budget()): (Long?) -> KernelKeepRefusal? = { size ->
        KernelKeepIncoming.refusal(size) ?: KernelKeepRefusal.DEVICE_MEMORY.takeIf { size != null && size > budget }
    }
}

/**
 * Un média lu par blocs, sans jamais les recoller : une taille tue se lit sans tampon qui double ni copie finale, et le
 * chiffrement relit chaque part là où elle est. Les blocs ne changent plus une fois lus.
 */
internal class KernelChunkedSource(private val chunks: List<ByteArray>) : KernelPlainSource {
    private val starts = LongArray(chunks.size).also { starts ->
        var at = 0L
        chunks.forEachIndexed { index, chunk ->
            starts[index] = at
            at += chunk.size
        }
    }

    override val size: Long = chunks.sumOf { it.size.toLong() }

    override fun read(offset: Long, length: Int): ByteArray {
        require(offset >= 0 && length >= 0 && offset + length <= size) { "lecture hors du média" }
        val out = ByteArray(length)
        if (length == 0) return out
        var index = chunkAt(offset)
        var within = (offset - starts[index]).toInt()
        var written = 0
        while (written < length) {
            val chunk = chunks[index]
            val count = minOf(chunk.size - within, length - written)
            System.arraycopy(chunk, within, out, written, count)
            written += count
            index++
            within = 0
        }
        return out
    }

    private fun chunkAt(offset: Long): Int {
        val found = java.util.Arrays.binarySearch(starts, offset)
        return if (found >= 0) found else -found - 2
    }
}

/**
 * La lecture BORNÉE (#24445) : une taille annoncée au-delà de ce que la garde tient en mémoire — la borne du Kernel ou le
 * tas de l'appareil ([KernelKeepHeap]) — est refusée avant le premier octet, une taille tue l'est dès que le flux la
 * dépasse. Une taille annoncée et tenue se lit d'un bloc ; une taille tue, par blocs jamais recollés
 * ([KernelChunkedSource]). Un flux qui s'arrête avant l'annonce est un média COUPÉ, refusé plutôt que gardé à moitié ; une
 * lecture qui épuise malgré tout le tas dit que l'appareil manque de mémoire, jamais par la mort du processus. [refusal] : un témoin la
 * resserre pour ne pas lire cent mégaoctets.
 */
object KernelKeepReader {
    private const val CHUNK = 64 * 1024

    fun read(
        input: InputStream,
        declaredLength: Long?,
        refusal: (Long?) -> KernelKeepRefusal? = KernelKeepHeap.refusal(),
    ): KernelKeepFetch = try {
        refusal(declaredLength)?.let { KernelKeepFetch.Refused(it) }
            ?: if (declaredLength != null && declaredLength >= 0) exactly(input, declaredLength.toInt(), refusal) else growing(input, refusal)
    } catch (_: OutOfMemoryError) {
        KernelKeepFetch.Refused(KernelKeepRefusal.DEVICE_MEMORY)
    }

    private fun exactly(input: InputStream, length: Int, refusal: (Long?) -> KernelKeepRefusal?): KernelKeepFetch {
        val bytes = ByteArray(length)
        if (fill(input, bytes) < length) return KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
        val next = input.read()
        if (next < 0) return KernelKeepFetch.Read(bytes)
        return growing(input, refusal, listOf(bytes, byteArrayOf(next.toByte())))
    }

    /** Une taille tue, ou un flux plus long que l'annonce : bloc par bloc, borné à chaque bloc. */
    private fun growing(
        input: InputStream,
        refusal: (Long?) -> KernelKeepRefusal?,
        already: List<ByteArray> = emptyList(),
    ): KernelKeepFetch {
        val chunks = already.toMutableList()
        var total = chunks.sumOf { it.size.toLong() }
        refusal(total)?.let { return KernelKeepFetch.Refused(it) }
        while (true) {
            val chunk = ByteArray(CHUNK)
            val filled = fill(input, chunk)
            if (filled == 0) break
            total += filled
            refusal(total)?.let { return KernelKeepFetch.Refused(it) }
            chunks += if (filled == CHUNK) chunk else chunk.copyOf(filled)
            if (filled < CHUNK) break
        }
        return KernelKeepFetch.Read(chunks.singleOrNull()?.let(KernelPlainSource::of) ?: KernelChunkedSource(chunks.toList()))
    }

    /** Remplit [into] autant que le flux le permet ; rend le nombre d'octets lus, moins que la taille à la fin du flux. */
    private fun fill(input: InputStream, into: ByteArray): Int {
        var filled = 0
        while (filled < into.size) {
            val read = input.read(into, filled, into.size - filled)
            if (read < 0) break
            filled += read
        }
        return filled
    }
}

/**
 * Le média par le réseau, comme « Enregistrer » le télécharge (`GalleryMediaSaver`) mais sans fichier : aucun cache HTTP,
 * aucune adresse autre que HTTPS ou HTTP, aucune identité. Une réponse en échec se dit « illisible » ; une coupure ou une panne
 * passagère, « injoignable », qui se réessaie. [totalMs] borne TOUTE la lecture, qu'un serveur au compte-gouttes tiendrait ouverte sans
 * fin ; annulée — le compte est sorti —, elle COUPE sa connexion. `HttpURLConnection` ne le savait pas : fermer son flux
 * confie le reste du corps à un nettoyeur qui le lit en tenant le verrou, et notre propre fermeture l'attendait jusqu'au bout.
 */
class KernelKeepHttpFetcher internal constructor(
    private val totalMs: Long = TOTAL_MS,
    client: OkHttpClient = OkHttpClient.Builder().followSslRedirects(false).build(),
) : KernelKeepFetching {
    private val calls = client.newBuilder().connectTimeout(TIMEOUT_MS, TimeUnit.MILLISECONDS).readTimeout(TIMEOUT_MS, TimeUnit.MILLISECONDS).build()

    @Inject
    constructor(shared: OkHttpClient, contributors: Set<@JvmSuppressWildcards HttpClientContributor>) :
        this(TOTAL_MS, MediaHttpClient.deriveForSignedMedia(shared, contributors) { emptyMap() })

    override suspend fun fetch(request: KernelKeepRequest): KernelKeepFetch =
        withTimeoutOrNull(totalMs) { read(request) } ?: KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE)

    private suspend fun read(request: KernelKeepRequest): KernelKeepFetch = withContext(Dispatchers.IO) {
        if (!KernelKeepAddress.isFetchable(request.url)) return@withContext KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
        try {
            val call = calls.newCall(Request.Builder().url(request.url.trim()).build())
            val cutter = launch(start = CoroutineStart.UNDISPATCHED) {
                try {
                    awaitCancellation()
                } finally {
                    call.cancel()
                }
            }
            try {
                call.execute().use { response ->
                    val body = response.body
                    if (response.failsForNow()) return@withContext KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE)
                    if (!response.isSuccessful || body == null) return@withContext KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
                    val length = body.contentLength().takeIf { it >= 0 }
                    StoppableStream(body.byteStream(), coroutineContext::ensureActive).use { KernelKeepReader.read(it, length) }
                }
            } finally {
                cutter.cancel()
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: IOException) {
            ensureActive()
            KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE)
        } catch (_: IllegalArgumentException) {
            KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
        }
    }

    /** Une panne passagère du serveur de fichiers, ou trop de demandes : le média n'a pas disparu. */
    private fun Response.failsForNow(): Boolean = code == HTTP_CLIENT_TIMEOUT || code == HTTP_TOO_MANY_REQUESTS || code >= HTTP_INTERNAL_ERROR

    /** Un flux bloquant qui demande, avant chaque bloc, si sa lecture vaut encore. */
    private class StoppableStream(private val input: InputStream, private val goOn: () -> Unit) : InputStream() {
        override fun read(): Int = goOn().let { input.read() }

        override fun read(into: ByteArray, offset: Int, length: Int): Int = goOn().let { input.read(into, offset, length) }

        override fun close() = input.close()
    }

    private companion object {
        const val TIMEOUT_MS = 30_000L
        const val TOTAL_MS = 600_000L
        const val HTTP_TOO_MANY_REQUESTS = 429
    }
}

/**
 * Une pièce reçue d'une autre app, sous le nom et le type qu'elle lui donnait : le Kernel lit son flux, jamais le disque.
 * [piece] : ce qui l'identifie sur l'appareil, sa copie changeant à chaque partage ; `null` quand rien ne le dit.
 */
class KernelSharedFile(val name: String, val mimeType: String, val size: Long, val piece: String? = null, val open: () -> InputStream)

/** Une pièce d'un partage entrant : ce qu'elle déclare, et sa lecture en mémoire. */
internal class KernelSharedPiece private constructor(val request: KernelKeepRequest, val read: suspend () -> KernelKeepFetch) {
    companion object {
        fun of(shared: KernelSharedFile): KernelSharedPiece = KernelSharedPiece(request(shared.name, shared.mimeType, shared.piece)) {
            withContext(Dispatchers.IO) {
                try {
                    shared.open().use { KernelKeepReader.read(it, shared.size) }
                } catch (_: IOException) {
                    KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
                }
            }
        }

        fun of(text: String?): KernelSharedPiece? = text?.takeIf { it.isNotBlank() }?.let { body ->
            KernelSharedPiece(request(KernelSharedText.name(body), KernelSharedText.MIME)) { KernelKeepFetch.Read(body.encodeToByteArray()) }
        }

        private fun request(name: String?, mimeType: String, piece: String? = null) =
            KernelKeepRequest(url = "", source = KernelKeepSource.FILES, name = name, mimeType = mimeType, piece = piece)
    }
}
