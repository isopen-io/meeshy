package me.meeshy.sdk.e2ee.piece

import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import me.meeshy.core.e2ee.attachment.E2eeAttachmentCipher
import me.meeshy.core.e2ee.attachment.E2eeAttachmentException
import me.meeshy.core.e2ee.attachment.E2eeAttachmentReader
import me.meeshy.core.e2ee.attachment.E2eeAttachmentSecret
import me.meeshy.core.e2ee.render.EndToEndPieceAddresses
import me.meeshy.sdk.session.PerAccountCache
import okhttp3.Call
import okhttp3.Request

/** Ce que l'on dit d'une pièce sans l'ouvrir : le type et le nom que son auteur a scellés, sa taille exacte. */
internal data class EndToEndPieceFacts(val contentType: String, val fileName: String?, val size: Long)

/**
 * **Où vivent les pièces chiffrées de bout en bout de cet appareil** (#13047). Sur le disque, le blob RESTE chiffré, sous un
 * nom qui n'est qu'une empreinte ; sa clé ne vit qu'au coffre et, le temps du processus, ici en mémoire. Le clair n'existe
 * que dans la mémoire de qui lit ([EndToEndPieceProvider]) : aucune copie, aucun cache d'images ni de lecture.
 *
 * Un blob ne se rend qu'après vérification de son condensat et de son HMAC, à CHAQUE ouverture ; refusé, il quitte le
 * disque. Le téléchargement ne dépasse jamais la taille que l'auteur a scellée. Journal : aucun.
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
        }
    }

    fun forgetAll() {
        pieces.clear()
        downloads.clear()
        directory.deleteRecursively()
    }

    override suspend fun clear(): Unit = forgetAll()

    private fun download(piece: Piece, file: File, onCall: (Call) -> Unit) {
        val expected = E2eeAttachmentCipher.blobSize(piece.secret.size)
        val request = Request.Builder().url("${apiBaseUrl().trimEnd('/')}/attachments/${piece.blobId}").header("Accept-Encoding", "identity").build()
        val call = client().newCall(request).also(onCall)
        directory.mkdirs()
        val staged = File(directory, "$STAGING${UUID.randomUUID()}")
        try {
            call.execute().use { response ->
                val body = response.body
                if (!response.isSuccessful || body == null) throw FileNotFoundException("sealed piece unavailable (${response.code})")
                if (body.contentLength() !in setOf(-1L, expected)) throw IOException("sealed piece of another size")
                staged.outputStream().use { out -> body.byteStream().copyAtMost(expected, out) }
            }
            if (staged.length() != expected || !staged.renameTo(file)) throw IOException("sealed piece not kept")
        } finally {
            staged.delete()
        }
        trim(keeping = file)
    }

    private fun java.io.InputStream.copyAtMost(limit: Long, out: java.io.OutputStream) {
        val buffer = ByteArray(BUFFER_BYTES)
        var written = 0L
        while (true) {
            val read = read(buffer)
            if (read < 0) return
            written += read
            if (written > limit) throw IOException("sealed piece of another size")
            out.write(buffer, 0, read)
        }
    }

    /** Les blobs les moins récemment lus partent d'abord : ils se retéléchargent. */
    private fun trim(keeping: File) {
        val kept = directory.listFiles().orEmpty().filter { it.isFile && !it.name.startsWith(STAGING) }.sortedByDescending { it.lastModified() }
        var total = keeping.length()
        kept.filter { it.name != keeping.name }.forEach { blob ->
            total += blob.length()
            if (total > capacityBytes) blob.delete()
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
        private const val STAGING = "staging-"
        private const val CAPACITY_BYTES = 512L * 1024 * 1024
        private const val BUFFER_BYTES = 64 * 1024
        private val BLOB_ID = Regex("[0-9a-f]{24}")
    }
}
