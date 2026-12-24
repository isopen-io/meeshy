package me.meeshy.sdk.e2ee.piece

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.Base64
import java.util.UUID
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.core.e2ee.attachment.E2eeAttachmentCipher
import me.meeshy.core.e2ee.attachment.E2eeAttachmentReader
import me.meeshy.core.e2ee.attachment.E2eeAttachmentSecret
import me.meeshy.core.e2ee.content.E2eeAttachmentKind
import me.meeshy.core.e2ee.content.E2eeAttachmentPointer
import me.meeshy.core.e2ee.content.E2eeAttachmentThumbnail
import me.meeshy.core.e2ee.content.E2eeAttachmentTranscript
import me.meeshy.sdk.media.MediaUploadSource

/** L'affiche d'une vidéo, lue en flux comme sa pièce. */
internal class SealablePoster(val contentType: String, val clear: () -> InputStream)

/** Une pièce à sceller : son clair se LIT en flux ([clear], refermé par le scelleur), il ne se pose nulle part. */
internal class SealablePiece(
    val contentType: String,
    val fileName: String?,
    val width: Int? = null,
    val height: Int? = null,
    val durationMs: Long? = null,
    val thumbHash: String? = null,
    val transcript: E2eeAttachmentTranscript? = null,
    val poster: SealablePoster? = null,
    val clear: () -> InputStream,
) {
    override fun toString(): String = "SealablePiece()"
}

/** Le dépôt d'un blob DÉJÀ chiffré ; rend son identifiant serveur, ou lève. */
internal fun interface SealedBlobDeposit {
    suspend fun deposit(blob: File, digest: ByteArray): String
}

/**
 * **Une pièce se chiffre sur l'appareil avant de partir** (#26305, miroir d'`EndToEndPieceSealer`, iOS). Le clair passe du
 * flux d'origine au chiffré `client-v1` sans copie : seul le blob CHIFFRÉ touche le disque, le temps de son dépôt. Sa clé, son
 * condensat, son nom, son type et ses mesures partent dans le pointeur, donc sous libsignal.
 *
 * Tout ou rien : la première pièce qui échoue lève, et aucun pointeur n'est rendu. Un blob déjà déposé reste orphelin et
 * illisible au serveur, sa clé meurt ici.
 */
internal class EndToEndPieceSealing(
    private val directory: File,
    private val deposits: SealedBlobDeposit,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun seal(pieces: List<SealablePiece>): List<E2eeAttachmentPointer> = pieces.map { pointerOf(it) }

    private suspend fun pointerOf(piece: SealablePiece): E2eeAttachmentPointer {
        val (id, secret) = depositOf(piece.clear)
        val poster = piece.poster?.let { poster ->
            val (posterId, posterSecret) = depositOf(poster.clear)
            E2eeAttachmentThumbnail(poster.contentType, posterSecret.digest.base64(), posterId, posterSecret.key.base64(), posterSecret.size)
        }
        return E2eeAttachmentPointer(
            contentType = piece.contentType,
            digest = secret.digest.base64(),
            durationMs = piece.durationMs,
            fileName = piece.fileName?.takeIf { it.isNotBlank() },
            height = piece.height?.toLong(),
            id = id,
            key = secret.key.base64(),
            kind = kindOf(piece.contentType),
            scheme = E2eeAttachmentCipher.SCHEME,
            size = secret.size,
            thumbHash = piece.thumbHash,
            thumbnail = poster,
            transcript = piece.transcript,
            width = piece.width?.toLong(),
        )
    }

    private suspend fun depositOf(clear: () -> InputStream): Pair<String, E2eeAttachmentSecret> = withContext(io) {
        directory.mkdirs()
        val blob = File(directory, UUID.randomUUID().toString())
        try {
            val secret = clear().use { input -> blob.outputStream().use { out -> E2eeAttachmentCipher.seal(input, out) } }
            deposits.deposit(blob, secret.digest) to secret
        } finally {
            blob.delete()
        }
    }

    private fun kindOf(contentType: String): E2eeAttachmentKind = when (contentType.substringBefore('/').lowercase()) {
        "image" -> E2eeAttachmentKind.IMAGE
        "video" -> E2eeAttachmentKind.VIDEO
        "audio" -> E2eeAttachmentKind.AUDIO
        else -> E2eeAttachmentKind.FILE
    }

    private fun ByteArray.base64(): String = Base64.getEncoder().encodeToString(this)

    companion object {
        const val DIRECTORY = "e2ee-outgoing"
    }
}

/** Le clair d'une pièce ouverte, lu morceau par morceau en mémoire ; refermer le flux referme son lecteur. */
internal class OpenedPieceStream(private val reader: E2eeAttachmentReader, private var position: Long = 0L) : InputStream() {
    override fun read(): Int = ByteArray(1).let { if (read(it, 0, 1) < 0) -1 else it[0].toInt() and 0xFF }

    override fun read(into: ByteArray, offset: Int, count: Int): Int {
        if (count == 0) return 0
        if (position >= reader.size) return -1
        val read = reader.read(position, into, offset, count)
        if (read <= 0) throw IOException("sealed piece ended early")
        position += read
        return read
    }

    override fun close() = reader.close()
}

/** Une pièce ouverte sur l'appareil, vue par la file des envois ordinaires : relisible, jamais posée en clair sur le disque. */
internal class OpenedPieceUpload(override val size: Long, private val newReader: () -> E2eeAttachmentReader) : MediaUploadSource {
    override fun open(offset: Long): InputStream {
        require(offset in 0..size) { "offset $offset outside 0..$size" }
        return OpenedPieceStream(newReader(), offset)
    }
}
