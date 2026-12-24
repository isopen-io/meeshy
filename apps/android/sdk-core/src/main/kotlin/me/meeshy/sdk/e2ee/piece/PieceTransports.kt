package me.meeshy.sdk.e2ee.piece

import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.util.Base64
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.TusUploadExtras
import me.meeshy.sdk.media.TusUploadRepository
import me.meeshy.sdk.model.media.TusUploadContext
import me.meeshy.sdk.model.media.TusUploadMetadata
import me.meeshy.sdk.net.NetworkResult
import okhttp3.Call
import okhttp3.Request

/** Le dépôt d'un blob chiffré par la voie TUS `e2ee-attachment` : un nom et un type neutres, et son condensat. */
internal class TusSealedBlobDeposit(private val uploads: TusUploadRepository) : SealedBlobDeposit {
    override suspend fun deposit(blob: File, digest: ByteArray): String {
        val item = MediaUploadItem.onDisk(blob, TusUploadMetadata.E2EE_BLOB_FILE_NAME, TusUploadMetadata.E2EE_BLOB_MIME_TYPE)
        val extras = TusUploadExtras(blobDigest = Base64.getEncoder().encodeToString(digest))
        return when (val result = uploads.upload(item, TusUploadContext.E2EE_ATTACHMENT, extras = extras)) {
            is NetworkResult.Success -> result.data.firstOrNull()?.id?.takeIf { it.isNotBlank() } ?: throw IOException("sealed blob not kept")
            is NetworkResult.Failure -> throw IOException("sealed blob refused (${result.error.code})")
        }
    }
}

/** L'original d'une pièce que le serveur garde lisible, lu en flux. */
internal fun interface ServedOriginals {
    fun open(attachmentId: String): InputStream
}

/** L'adresse se compose de l'identifiant seul : celle que la pièce annonce ne reçoit jamais le jeton du compte. */
internal class HttpServedOriginals(
    private val apiBaseUrl: () -> String,
    private val client: () -> Call.Factory,
) : ServedOriginals {
    override fun open(attachmentId: String): InputStream {
        if (!SERVER_ID.matches(attachmentId)) throw FileNotFoundException("not a served piece")
        val request = Request.Builder().url("${apiBaseUrl().trimEnd('/')}/attachments/$attachmentId").build()
        val response = client().newCall(request).execute()
        val body = response.body
        if (!response.isSuccessful || body == null) {
            response.close()
            throw FileNotFoundException("served piece unavailable (${response.code})")
        }
        return body.byteStream()
    }

    private companion object {
        val SERVER_ID = Regex("[0-9a-f]{24}")
    }
}
