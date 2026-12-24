package me.meeshy.sdk.net.api

import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.AttachmentMetadataResponse
import me.meeshy.sdk.model.AttachmentStatusUser
import me.meeshy.sdk.model.TranscribeRequest
import kotlinx.serialization.json.JsonElement
import me.meeshy.sdk.model.MediaUploadResponse
import me.meeshy.sdk.model.composer.SharedMediaPage
import me.meeshy.sdk.model.media.AttachmentStatusBody
import me.meeshy.sdk.net.routes.ApiRoutesAttachments
import okhttp3.MultipartBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Multipart
import retrofit2.http.Path
import retrofit2.http.POST
import retrofit2.http.Part
import retrofit2.http.Query

/**
 * Media upload surface — port of iOS `AttachmentUploader`'s
 * `POST /attachments/upload`. Files are sent as multipart `files` parts; the
 * gateway responds with `{ attachments: [...] }` (see `messageAttachmentSchema`).
 */
interface MediaApi {
    @Multipart
    @POST("attachments/upload")
    suspend fun upload(
        @Part files: List<MultipartBody.Part>,
    ): ApiResponse<MediaUploadResponse>

    @GET("attachments/{id}/status-details")
    suspend fun statusDetails(@Path("id") attachmentId: String): ApiResponse<List<AttachmentStatusUser>>

    @POST("attachments/{id}/transcribe")
    suspend fun transcribe(@Path("id") attachmentId: String, @Body body: TranscribeRequest): ApiResponse<kotlinx.serialization.json.JsonElement>

    /**
     * Consommation d'un média (`listened` / `watched` / `viewed` / `downloaded`), avec les
     * plages continues et leur fin. La charge utile de la réponse n'est pas lue.
     */
    @POST("attachments/{attachmentId}/status")
    suspend fun reportStatus(
        @Path("attachmentId") attachmentId: String,
        @Body body: AttachmentStatusBody,
    ): ApiResponse<JsonElement>

    /** La pièce relue pour CE lecteur, son adresse resignée (#23090) ; 404 si elle n'existe plus ou lui est refusée. */
    @GET(ApiRoutesAttachments.BY_ATTACHMENT_ID_METADATA)
    suspend fun metadata(@Path("attachmentId") attachmentId: String): ApiResponse<AttachmentMetadataResponse>

    /** Les pièces de toutes mes conversations, les plus récentes d'abord : par nom ([query]), par famille (#23090). Inscrits seulement. */
    @GET(ApiRoutesAttachments.SEARCH)
    suspend fun search(
        @Query("q") query: String?,
        @Query("family") family: String?,
        @Query("cursor") cursor: String?,
        @Query("limit") limit: Int,
    ): ApiResponse<SharedMediaPage>

    /**
     * Efface UNE pièce (`DELETE /attachments/:attachmentId`) : celui qui l'a déposée, ou un rôle de modération, y a droit
     * (403 sinon). La passerelle retire la ligne et les fichiers ; elle ne diffuse aucun événement aux autres membres.
     */
    @DELETE("attachments/{attachmentId}")
    suspend fun delete(@Path("attachmentId") attachmentId: String): ApiResponse<JsonElement>
}
