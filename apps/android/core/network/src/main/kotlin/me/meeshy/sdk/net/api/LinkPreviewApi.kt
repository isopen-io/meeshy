package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import kotlinx.serialization.Serializable
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.routes.ApiRoutesLinkPreview
import retrofit2.Retrofit
import retrofit2.http.GET
import retrofit2.http.Query

/** L'aperçu d'un site lu par la passerelle ; [image] : un JPEG réduit, en base64, dans la même réponse. */
@Serializable
data class ServedLinkPreview(
    val title: String? = null,
    val description: String? = null,
    val siteName: String? = null,
    val image: Image? = null,
) {
    @Serializable
    data class Image(val data: String, val width: Int = 0, val height: Int = 0)
}

interface LinkPreviewApi {
    /** `data: null` : rien de lisible, ou l'aperçu des liens est coupé. Comptes inscrits seulement, 30 par minute. */
    @GET(ApiRoutesLinkPreview.ROOT)
    suspend fun preview(@Query("url") url: String): ApiResponse<ServedLinkPreview>
}

@Module
@InstallIn(SingletonComponent::class)
object LinkPreviewApiModule {
    @Provides
    @Singleton
    fun provideLinkPreviewApi(retrofit: Retrofit): LinkPreviewApi = retrofit.create(LinkPreviewApi::class.java)
}
