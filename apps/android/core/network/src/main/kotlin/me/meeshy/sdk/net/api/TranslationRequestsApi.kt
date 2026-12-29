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

/** Jusqu'à [MAX_TARGETS] contenus demandés dans une même langue : chacun garde son idempotence, son crédit et son refus. */
@Serializable
data class TranslationRequestBatchBody(val targets: List<TranslationRequest.Target>, val targetLanguage: String) {
    companion object {
        const val MAX_TARGETS: Int = 20
    }
}

/** Ce que rend un lot pour un contenu, dans l'ordre demandé : sa demande, ou son refus. */
@Serializable
data class TranslationRequestBatchEntry(val request: JsonElement? = null, val refusal: Refusal? = null) {
    @Serializable
    data class Refusal(val status: Int, val code: String? = null)
}

/** Demander une traduction, et relire celles que ce compte a demandées (#26314). */
interface TranslationRequestsApi {
    /** Idempotent : redemander la même chose ne lance rien de plus. */
    @POST(ApiRoutesTranslationRequests.ROOT)
    suspend fun ask(@Body body: TranslationRequestBody): ApiResponse<TranslationRequest>

    /** Une passerelle qui ne connaît pas les lots répond 400. */
    @POST(ApiRoutesTranslationRequests.ROOT)
    suspend fun askTogether(@Body body: TranslationRequestBatchBody): ApiResponse<List<TranslationRequestBatchEntry>>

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
