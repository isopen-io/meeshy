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
import retrofit2.Retrofit
import retrofit2.http.GET

/** Les paires de langues que le serveur montre traduites par défaut ; une liste vide montre partout l'original. */
@Serializable
data class TranslationDisplayDocument(val defaultRules: List<TranslationDisplaySettings.ServedRule> = emptyList())

interface TranslationDisplayApi {
    @GET(ApiRoutesTranslationDisplay.ROOT)
    suspend fun document(): ApiResponse<TranslationDisplayDocument>
}

@Module
@InstallIn(SingletonComponent::class)
object TranslationDisplayApiModule {
    @Provides
    @Singleton
    fun provideTranslationDisplayApi(retrofit: Retrofit): TranslationDisplayApi =
        retrofit.create(TranslationDisplayApi::class.java)
}
