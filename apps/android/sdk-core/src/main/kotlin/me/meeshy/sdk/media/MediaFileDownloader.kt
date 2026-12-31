package me.meeshy.sdk.media

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.mediacache.MediaCacheDirective
import me.meeshy.sdk.model.mediacache.TransferProgressCadence
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Request
import okhttp3.Response
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Un fichier de transit complet, avec ce que le serveur permet d'en faire. */
class StagedDownload(val file: File, val directive: MediaCacheDirective, val bytes: Long)

/** Le serveur dit que le média n'existe plus (404/410) : rappelé, expiré ou consommé — inutile de réessayer. */
class MediaGoneException(val statusCode: Int) : IOException("Media gone ($statusCode)")

/** Réponse non réussie du serveur (hors 404/410). */
class MediaHttpException(val statusCode: Int) : IOException("Media request failed ($statusCode)")

/**
 * **Télécharge une ressource vers un FICHIER, jamais vers un tableau d'octets** (miroir de `MediaFileDownloader`,
 * iOS). Le corps de la réponse est copié par tampons de 64 Ko dans un fichier de [stagingDir] : une vidéo de 200 Mo ne
 * transite jamais par la mémoire. L'appelant est propriétaire du fichier rendu (il le déplace dans le cache ou le
 * supprime) ; en échec ou en annulation, rien ne reste — sauf dans la [PartialDownload] que l'appelant a donnée : les
 * octets reçus y attendent, et le téléchargement suivant ne demande que la suite (#26837).
 *
 * La progression est cadencée ([TransferProgressCadence] : premier et dernier rapport, intervalle minimal) pour ne pas
 * recomposer toutes les surfaces.
 *
 * Brique opaque : ni cache, ni clé, ni profil. Le client OkHttp reçu est celui des médias, qui ne porte l'identité que
 * vers l'origine de l'API.
 */
class MediaFileDownloader(
    private val client: Call.Factory,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    suspend fun download(
        url: String,
        stagingDir: File,
        expectedBytes: Long,
        partial: PartialDownload? = null,
        onProgress: (written: Long, expected: Long) -> Unit,
    ): StagedDownload {
        val resume = partial?.resumePoint()
        if (resume != null) onProgress(resume.offset, resume.totalBytes ?: expectedBytes)
        val call = client.newCall(request(url, resume))
        return stoppingWithCaller(call) {
            call.await().use { response ->
                withContext(io) { stream(response, destination(response, stagingDir, expectedBytes, partial, resume), onProgress) }
            }
        }
    }

    /** Un texte court, lu d'un coup : la fiche d'une pièce. */
    suspend fun text(url: String): String {
        val call = client.newCall(Request.Builder().url(url).get().build())
        return stoppingWithCaller(call) {
            call.await().use { response ->
                refuse(response)
                withContext(io) { response.body?.string().orEmpty() }
            }
        }
    }

    private fun refuse(response: Response) {
        if (MediaCacheDirective.meansGone(response.code)) throw MediaGoneException(response.code)
        if (!response.isSuccessful) throw MediaHttpException(response.code)
    }

    /** `identity` : un corps recodé en route n'a ni la taille ni les octets du fichier, sa suite ne se demande pas. */
    private fun request(url: String, resume: ResumePoint?): Request {
        val builder = Request.Builder().url(url).get().header("Accept-Encoding", "identity")
        if (resume != null) builder.header("Range", "bytes=${resume.offset}-").header("If-Range", resume.validator)
        return builder.build()
    }

    /** Annuler l'appelant ferme la connexion : une lecture bloquée ne garde ni le fichier ni son tour. */
    private suspend fun <T> stoppingWithCaller(call: Call, block: suspend () -> T): T = coroutineScope {
        val watcher = launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                awaitCancellation()
            } finally {
                call.cancel()
            }
        }
        try {
            block()
        } catch (failure: IOException) {
            ensureActive()
            throw failure
        } finally {
            watcher.cancel()
        }
    }

    /** Où s'écrivent les octets d'une réponse : à partir d'[offset] dans [file], qui survit à une coupure si [isKept]. */
    private class Destination(val file: File, val offset: Long, val expected: Long, val isKept: Boolean) {
        /** Cache vidé ou compte changé pendant le transfert : ce qui descend n'a plus de place, et ne se signale pas en échec. */
        fun ensureStillThere() {
            if (!file.exists()) throw SharedTransferCancelledException()
        }
    }

    private fun destination(
        response: Response,
        stagingDir: File,
        expectedBytes: Long,
        partial: PartialDownload?,
        resume: ResumePoint?,
    ): Destination {
        if (response.code == MediaResumeLaw.RANGE_NOT_SATISFIABLE) partial?.forget()
        refuse(response)
        val declared = response.body?.contentLength() ?: throw IOException("Empty media body")
        val mayPersist = directive(response).mayPersist
        if (partial != null && resume != null && response.code == MediaResumeLaw.PARTIAL_CONTENT) {
            if (!MediaResumeLaw.continues(response, resume)) {
                partial.forget()
                throw IOException("Range not honored")
            }
            val expected = if (declared > 0) resume.offset + declared else expectedBytes
            if (mayPersist) return Destination(partial.file, resume.offset, expected, isKept = true)
            val takenDown = transit(stagingDir)
            if (!partial.file.renameTo(takenDown)) throw IOException("Partial download not movable")
            partial.forget()
            return Destination(takenDown, resume.offset, expected, isKept = false)
        }
        val expected = if (declared > 0) declared else expectedBytes
        val validator = MediaResumeLaw.validator(response).takeIf { mayPersist }
        if (partial == null || validator == null) {
            partial?.forget()
            return Destination(transit(stagingDir), 0L, expected, isKept = false)
        }
        partial.begin(validator, declared.takeIf { it > 0 })
        return Destination(partial.file, 0L, expected, isKept = true)
    }

    private fun transit(stagingDir: File): File {
        stagingDir.mkdirs()
        return File(stagingDir, UUID.randomUUID().toString())
    }

    private fun directive(response: Response): MediaCacheDirective =
        MediaCacheDirective.fromCacheControl(response.header("Cache-Control"))

    private suspend fun stream(response: Response, target: Destination, onProgress: (Long, Long) -> Unit): StagedDownload {
        val body = response.body ?: throw IOException("Empty media body")
        val declared = body.contentLength()
        val cadence = TransferProgressCadence()
        var received = 0L
        try {
            val context = currentCoroutineContext()
            RandomAccessFile(target.file, "rw").use { it.setLength(target.offset) }
            FileOutputStream(target.file, true).buffered(BUFFER_BYTES).use { out ->
                val source = body.source()
                val buffer = ByteArray(BUFFER_BYTES)
                while (true) {
                    context.ensureActive()
                    val read = source.read(buffer)
                    if (read < 0) break
                    out.write(buffer, 0, read)
                    received += read
                    val whole = target.offset + received
                    if (cadence.admits(whole, target.expected, clock())) {
                        target.ensureStillThere()
                        onProgress(whole, target.expected)
                    }
                }
            }
            if (received == 0L || (declared > 0 && received != declared)) throw IOException("Truncated media ($received/$declared)")
            target.ensureStillThere()
        } catch (failure: Throwable) {
            if (!target.isKept) target.file.delete()
            throw failure
        }
        val whole = target.offset + received
        onProgress(whole, if (target.expected > 0) target.expected else whole)
        return StagedDownload(target.file, directive(response), whole)
    }

    private suspend fun Call.await(): Response = suspendCancellableCoroutine { continuation ->
        continuation.invokeOnCancellation { cancel() }
        enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (continuation.isActive) continuation.resumeWithException(e)
            }

            override fun onResponse(call: Call, response: Response) {
                if (continuation.isActive) continuation.resume(response) else response.close()
            }
        })
    }

    private companion object {
        const val BUFFER_BYTES = 64 * 1024
    }
}
