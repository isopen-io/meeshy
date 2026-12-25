package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import kotlinx.serialization.Serializable
import me.meeshy.sdk.net.routes.ApiRoutesTranslationQuality
import retrofit2.Response
import retrofit2.Retrofit
import retrofit2.http.Body
import retrofit2.http.POST

/** Une paire de langues, un moteur, un type de contenu : ni texte, ni identifiant de contenu (#26319). */
@Serializable
data class TranslationQualityReportBody(
    val signal: String,
    val sourceLanguage: String? = null,
    val targetLanguage: String,
    val engine: String,
    val kind: String,
)

interface TranslationQualityApi {
    @POST(ApiRoutesTranslationQuality.ROOT)
    suspend fun send(@Body body: TranslationQualityReportBody): Response<Unit>
}

@Module
@InstallIn(SingletonComponent::class)
object TranslationQualityApiModule {
    @Provides
    @Singleton
    fun provideTranslationQualityApi(retrofit: Retrofit): TranslationQualityApi = retrofit.create(TranslationQualityApi::class.java)
}
