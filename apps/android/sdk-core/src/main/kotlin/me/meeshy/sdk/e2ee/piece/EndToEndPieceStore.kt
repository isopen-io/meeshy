package me.meeshy.sdk.e2ee.piece

import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import me.meeshy.core.e2ee.attachment.E2eeAttachmentCipher
import me.meeshy.core.e2ee.attachment.E2eeAttachmentException
import me.meeshy.core.e2ee.attachment.E2eeAttachmentReader
import me.meeshy.core.e2ee.attachment.E2eeAttachmentSecret
import me.meeshy.core.e2ee.render.EndToEndPieceAddresses
import me.meeshy.sdk.media.MediaResumeLaw
import me.meeshy.sdk.media.PartialDownloads
import me.meeshy.sdk.media.ResumePoint
import me.meeshy.sdk.model.mediacache.MediaCacheDirective
import me.meeshy.sdk.session.PerAccountCache
import okhttp3.Call
import okhttp3.Request
import okhttp3.Response

/** Ce que l'on dit d'une pièce sans l'ouvrir : le type et le nom que son auteur a scellés, sa taille exacte. */
internal data class EndToEndPieceFacts(val contentType: String, val fileName: String?, val size: Long)

/**
 * **Où vivent les pièces chiffrées de bout en bout de cet appareil** (#13047). Sur le disque, le blob RESTE chiffré, sous un
 * nom qui n'est qu'une empreinte ; sa clé ne vit qu'au coffre et, le temps du processus, ici en mémoire. Le clair n'existe
 * que dans la mémoire de qui lit ([EndToEndPieceProvider]) : aucune copie, aucun cache d'images ni de lecture.
 *
 * Un blob ne se rend qu'après vérification de son condensat et de son HMAC, à CHAQUE ouverture ; refusé, il quitte le
 * disque. Le téléchargement ne dépasse jamais la taille que l'auteur a scellée. Journal : aucun.
 *
 * Un téléchargement coupé garde son début, chiffré lui aussi : la lecture suivante ne demande que la suite, une heure ou un
 * mois après (#26870). Un début ne s'ouvre jamais ; il part avec le message, avec le compte et avec la place qui manque.
 */
internal class EndToEndPieceStore(
    private val directory: File,
    private val authority: String,
    private val apiBaseUrl: () -> String,
    private val client: () -> Call.Factory,
    private val capacityBytes: Long = CAPACITY_BYTES,
) : EndToEndPieceAddresses, PerAccountCache {

    private class Piece(val blobId: String, val facts: EndToEndPieceFacts, val secret: E2eeAttachmentSecret)

    private val pieces = ConcurrentHashMap<String, Piece>()
    private val downloads = ConcurrentHashMap<String, Any>()
    private val interrupted = PartialDownloads(File(directory, INTERRUPTED))
    private val running: MutableSet<String> = ConcurrentHashMap.newKeySet()

    override fun addressOf(blobId: String, contentType: String, fileName: String?, secret: E2eeAttachmentSecret): String? {
        if (!BLOB_ID.matches(blobId) || secret.size !in 0..Long.MAX_VALUE / 2) return null
        val token = tokenOf(secret)
        pieces[token] = Piece(blobId, EndToEndPieceFacts(contentType, fileName, secret.size), secret)
        return "content://$authority/$token"
    }

    fun facts(token: String): EndToEndPieceFacts? = pieces[token]?.facts

    /** Le lecteur du clair, vérifié ; télécharge le blob s'il n'est pas là. Bloquant : jamais sur le fil principal. */
    fun open(token: String, onCall: (Call) -> Unit = {}): E2eeAttachmentReader {
        val piece = pieces[token] ?: throw FileNotFoundException("unknown sealed piece")
        val file = File(directory, token)
        synchronized(downloads.getOrPut(token) { Any() }) {
            if (!file.isFile) download(piece, file, onCall)
            return try {
                E2eeAttachmentCipher.reader(file, piece.secret).also { file.setLastModified(System.currentTimeMillis()) }
            } catch (_: E2eeAttachmentException) {
                file.delete()
                throw FileNotFoundException("sealed piece refused")
            }
        }
    }

    /** Le clair du message est effacé : sa pièce n'a plus de clé ici, et son blob quitte le disque. */
    fun forget(secrets: Collection<E2eeAttachmentSecret>) {
        secrets.map(::tokenOf).forEach { token ->
            pieces.remove(token)
            File(directory, token).delete()
            interrupted.of(token).forget()
        }
    }

    fun forgetAll() {
        pieces.clear()
        downloads.clear()
        directory.deleteRecursively()
    }

    override suspend fun clear(): Unit = forgetAll()

    private fun download(piece: Piece, file: File, onCall: (Call) -> Unit) {
        val token = file.name
        val begun = interrupted.of(token)
        val whole = E2eeAttachmentCipher.blobSize(piece.secret.size)
        val resume = begun.resumePoint()
        var keepsStart = resume != null
        running += token
        try {
            client().newCall(request(piece, resume)).also(onCall).execute().use { response ->
                keepsStart = keepsStart && !refusesForGood(response)
                val body = response.body
                if (!response.isSuccessful || body == null) throw FileNotFoundException("sealed piece unavailable (${response.code})")
                val start = if (resume != null && response.code == MediaResumeLaw.PARTIAL_CONTENT) resume.offset else 0L
                keepsStart = false
                if (resume != null && start > 0L && !MediaResumeLaw.continues(response, resume)) throw IOException("sealed piece of another version")
                if (body.contentLength() !in setOf(-1L, whole - start)) throw IOException("sealed piece of another size")
                val validator = MediaResumeLaw.validator(response).takeIf { mayBeKept(response) }
                if (start == 0L) begun.begin(validator, whole)
                RandomAccessFile(begun.file, "rw").use { it.setLength(start) }
                keepsStart = if (start == 0L) validator != null else mayBeKept(response)
                FileOutputStream(begun.file, true).use { out ->
                    if (!body.byteStream().copiesAtMost(whole - start, out)) {
                        keepsStart = false
                        throw IOException("sealed piece of another size")
                    }
                }
            }
            if (begun.file.length() != whole || !begun.file.renameTo(file)) throw IOException("sealed piece not kept")
            keepsStart = false
        } finally {
            running -= token
            if (!keepsStart || !pieces.containsKey(token)) begun.forget()
        }
        // Le message effacé pendant que sa pièce descendait : rien n'atterrit après son effacement.
        if (!pieces.containsKey(token)) {
            file.delete()
            throw FileNotFoundException("forgotten sealed piece")
        }
        trim(keeping = file)
    }

    private fun request(piece: Piece, resume: ResumePoint?): Request {
        val builder = Request.Builder().url("${apiBaseUrl().trimEnd('/')}/attachments/${piece.blobId}").header("Accept-Encoding", "identity")
        if (resume != null) builder.header("Range", "bytes=${resume.offset}-").header("If-Range", resume.validator)
        return builder.build()
    }

    /** La pièce n'existe plus, ou son début n'a pas de suite ; une panne, elle, le laisse attendre. */
    private fun refusesForGood(response: Response): Boolean =
        MediaCacheDirective.meansGone(response.code) || response.code == MediaResumeLaw.RANGE_NOT_SATISFIABLE

    private fun mayBeKept(response: Response): Boolean =
        MediaCacheDirective.fromCacheControl(response.header("Cache-Control")).mayPersist

    /** `false` dès que la source en rend plus que [limit]. */
    private fun java.io.InputStream.copiesAtMost(limit: Long, out: java.io.OutputStream): Boolean {
        val buffer = ByteArray(BUFFER_BYTES)
        var written = 0L
        while (true) {
            val read = read(buffer)
            if (read < 0) return true
            written += read
            if (written > limit) return false
            out.write(buffer, 0, read)
        }
    }

    /** Les blobs et les débuts les moins récemment touchés partent d'abord : ils se retéléchargent. */
    private fun trim(keeping: File) {
        val blobs = directory.listFiles().orEmpty().filter { it.isFile && it.name != keeping.name }.map { it to { it.delete(); Unit } }
        val starts = interrupted.files().filter { it.name !in running }.map { it to { interrupted.of(it.name).forget() } }
        var total = keeping.length()
        (blobs + starts).sortedByDescending { (file, _) -> file.lastModified() }.forEach { (file, drop) ->
            total += file.length()
            if (total > capacityBytes) drop()
        }
    }

    private fun tokenOf(secret: E2eeAttachmentSecret): String =
        MessageDigest.getInstance("SHA-256").run {
            update(secret.digest)
            digest(secret.key)
        }.joinToString("") { "%02x".format(it) }

    internal companion object {
        const val DIRECTORY = "e2ee-pieces"
        const val AUTHORITY_SUFFIX = ".e2ee-pieces"
        private const val INTERRUPTED = "interrupted"
        private const val CAPACITY_BYTES = 512L * 1024 * 1024
        private const val BUFFER_BYTES = 64 * 1024
        private val BLOB_ID = Regex("[0-9a-f]{24}")
    }
}
