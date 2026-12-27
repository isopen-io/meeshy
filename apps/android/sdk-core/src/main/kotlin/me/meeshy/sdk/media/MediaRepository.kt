package me.meeshy.sdk.media

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import me.meeshy.sdk.model.ApiAttachmentTranscription
import me.meeshy.sdk.model.DEFAULT_MEDIA_MIME_TYPE
import me.meeshy.sdk.model.MediaUploadResponse
import me.meeshy.sdk.model.MessageTranscriptionFiche
import me.meeshy.sdk.model.TranscribeRequest
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.sdk.model.media.UploadProvenance
import me.meeshy.sdk.model.toUploadedMedia
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MediaApi
import me.meeshy.sdk.net.apiCall
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Pure construction of the multipart parts a media upload sends. Kept out of the
 * repository so the "which field name / which filename / which content type"
 * decisions stay JVM-testable without a network. The gateway accepts file parts
 * under the [FIELD_NAME] field (it filters file parts by type, not name — iOS
 * uses the same `files` name).
 */
object MediaUpload {
    const val FIELD_NAME: String = "files"
    const val DEFAULT_FILE_NAME: String = "upload"

    /** The advertised filename, falling back to [DEFAULT_FILE_NAME] when blank. */
    fun fileName(raw: String): String = raw.takeIf { it.isNotBlank() } ?: DEFAULT_FILE_NAME

    /** The content type, falling back to the octet-stream default when blank. */
    fun mimeType(raw: String): String = raw.takeIf { it.isNotBlank() } ?: DEFAULT_MEDIA_MIME_TYPE

    /**
     * #13820 — le champ par lequel la pièce d'un message déclare sa conversation, posé AVANT les fichiers : la passerelle
     * ne STOCKE jamais la pièce d'une conversation chiffrée de bout en bout (400 `E2EE_PLAINTEXT_REFUSED`). Elle ne peut pas
     * en refuser la RÉCEPTION : les octets déjà partis sur le fil arrivent, et sont jetés sans être gardés.
     */
    const val DESTINATION_FIELD_NAME: String = "conversationId"

    fun destinationPart(conversationId: String): MultipartBody.Part =
        MultipartBody.Part.createFormData(DESTINATION_FIELD_NAME, conversationId)

    /** #21177 — `metadata_<i>` : ce que la pièce de rang [index] déclare de sa naissance ; rien quand elle ne déclare rien. */
    fun metadataPart(index: Int, provenance: UploadProvenance): MultipartBody.Part? =
        provenance.multipartMetadata()?.let { MultipartBody.Part.createFormData("metadata_$index", it) }

    /** Builds the multipart `files` part for [item] with resolved name + content type, streamed from its source (#13551). */
    fun formPart(item: MediaUploadItem, onProgress: ((sent: Long, total: Long) -> Unit)? = null): MultipartBody.Part {
        val raw = item.requestBody(mimeType(item.mimeType).toMediaTypeOrNull())
        val body = if (onProgress == null) raw else ProgressRequestBody(raw, onProgress)
        return MultipartBody.Part.createFormData(FIELD_NAME, fileName(item.fileName), body)
    }
}

/** One piece of a shared upload: its octets, what it declares of its birth, and who hears its progress. */
data class UploadPiece(
    val item: MediaUploadItem,
    val provenance: UploadProvenance = UploadProvenance.NONE,
    val onProgress: ((sent: Long, total: Long) -> Unit)? = null,
)

/**
 * Uploads media to the gateway (`POST /attachments/upload`) and returns the
 * domain [UploadedMedia] items a composer references by id. Port of iOS
 * `AttachmentUploader`, generalised to multiple files and any MIME type (iOS only
 * uploads a single compressed JPEG avatar).
 *
 * Unusable rows in the response (blank id or url) are dropped rather than failing
 * the whole upload, so one degenerate attachment never discards the good ones.
 */
@Singleton
class MediaRepository @Inject constructor(
    private val mediaApi: MediaApi,
    private val sanitizer: OutgoingMediaSanitizer,
    private val seeder: UploadedMediaSeeder = UploadedMediaSeeder.None,
) {
    /** [onProgress] dit les octets de la pièce à mesure que la passerelle les lit (#16133) ; sans lui, rien ne change. */
    suspend fun upload(
        items: List<MediaUploadItem>,
        conversationId: String? = null,
        provenance: UploadProvenance = UploadProvenance.NONE,
        onProgress: ((sent: Long, total: Long) -> Unit)? = null,
    ): NetworkResult<List<UploadedMedia>> {
        if (items.isEmpty()) return NetworkResult.Success(emptyList())
        return send(items.map { UploadPiece(it, provenance, onProgress) }, conversationId)
            .map { response -> response.attachments.mapNotNull { it.toUploadedMedia() } }
    }

    /** Several pieces in ONE request (#26656), each with its own provenance and progress; the answer is rank for rank. */
    suspend fun uploadTogether(pieces: List<UploadPiece>, conversationId: String?): NetworkResult<List<UploadedMedia?>> =
        send(pieces, conversationId).map { it.byRank(pieces.size) }

    private suspend fun send(pieces: List<UploadPiece>, conversationId: String?): NetworkResult<MediaUploadResponse> {
        val clean = mutableListOf<Pair<MediaUploadItem, MediaUploadItem>>()
        try {
            pieces.forEach { (item) ->
                when (val result = sanitizer.sanitize(item)) {
                    is NetworkResult.Failure -> return result
                    is NetworkResult.Success -> clean += result.data to item
                }
            }
            val destination = conversationId?.takeIf { it.isNotBlank() }?.let(MediaUpload::destinationPart)
            val parts = listOfNotNull(destination) +
                clean.zip(pieces) { (sent, _), piece -> MediaUpload.formPart(sent, piece.onProgress) } +
                pieces.mapIndexedNotNull { rank, piece -> MediaUpload.metadataPart(rank, piece.provenance) }
            val result = apiCall { mediaApi.upload(parts) }
            if (result is NetworkResult.Success) seed(clean.map { (sent, _) -> sent }, result.data)
            return result
        } finally {
            clean.forEach { (sent, original) -> sanitizer.release(sent, original) }
        }
    }

    /**
     * Les octets envoyés entrent au cache sous l'adresse de LEUR pièce (#13861), lus avant que la copie nettoyée ne
     * quitte le disque. La réponse ne se rapproche des fichiers que rang pour rang ([MediaUploadResponse.byRank]) :
     * rien ne s'adopte plutôt qu'un fichier sous l'adresse d'un autre.
     */
    private suspend fun seed(sent: List<MediaUploadItem>, response: MediaUploadResponse) {
        sent.zip(response.byRank(sent.size)).forEach { (item, uploaded) -> uploaded?.let { seeder.seed(item, it) } }
    }

    /**
     * Demande la transcription d'une pièce son (`POST /attachments/:id/transcribe`, iOS `requestTranscription`). Le
     * résultat d'une transcription lancée arrive par la socket ; celle qui existait déjà revient ici, `null` sinon.
     */
    suspend fun requestTranscription(attachmentId: String): NetworkResult<ApiAttachmentTranscription?> =
        apiCall { mediaApi.transcribe(attachmentId, TranscribeRequest(force = false)) }
            .map { data -> completedTranscription(data) }

    private fun completedTranscription(data: JsonElement): ApiAttachmentTranscription? =
        runCatching { outcomeJson.decodeFromJsonElement(MessageTranscriptionFiche.TranscribeOutcome.serializer(), data) }
            .getOrNull()?.completed

    private companion object {
        val outcomeJson = Json { ignoreUnknownKeys = true }
    }
}
