package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import kotlinx.serialization.Serializable
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.routes.ApiRoutesTranslationDisplay
import me.meeshy.sdk.translation.TranslationDisplaySettings
import retrofit2.Response
import retrofit2.Retrofit
import retrofit2.http.GET
import retrofit2.http.Header

/** Les paires de langues que le serveur montre traduites par défaut ; une liste vide montre partout l'original. */
@Serializable
data class TranslationDisplayDocument(val defaultRules: List<TranslationDisplaySettings.ServedRule> = emptyList())

interface TranslationDisplayApi {
    /** Relu à chaque retour dans l'app ; [ifNoneMatch] rejoue le validateur gardé, un 304 dit que rien n'a changé. */
    @GET(ApiRoutesTranslationDisplay.ROOT)
    suspend fun document(@Header("If-None-Match") ifNoneMatch: String?): Response<ApiResponse<TranslationDisplayDocument>>
}

@Module
@InstallIn(SingletonComponent::class)
object TranslationDisplayApiModule {
    @Provides
    @Singleton
    fun provideTranslationDisplayApi(retrofit: Retrofit): TranslationDisplayApi =
        retrofit.create(TranslationDisplayApi::class.java)
}
