package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.routes.ApiRoutesTranslationRequests
import me.meeshy.sdk.translation.TranslationRequest
import retrofit2.Retrofit
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST

@Serializable
data class TranslationRequestBody(val target: TranslationRequest.Target, val targetLanguage: String)

/** Demander une traduction, et relire celles que ce compte a demandées (#26314). */
interface TranslationRequestsApi {
    /** Idempotent : redemander la même chose ne lance rien de plus. */
    @POST(ApiRoutesTranslationRequests.ROOT)
    suspend fun ask(@Body body: TranslationRequestBody): ApiResponse<TranslationRequest>

    /** Une par une : une demande que cette version ne sait pas lire ne fait pas perdre les autres. */
    @GET(ApiRoutesTranslationRequests.ROOT)
    suspend fun mine(): ApiResponse<List<JsonElement>>
}

@Module
@InstallIn(SingletonComponent::class)
object TranslationRequestsApiModule {
    @Provides
    @Singleton
    fun provideTranslationRequestsApi(retrofit: Retrofit): TranslationRequestsApi =
        retrofit.create(TranslationRequestsApi::class.java)
}
