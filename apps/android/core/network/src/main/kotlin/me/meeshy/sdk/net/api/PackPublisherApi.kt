package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.packs.PackPublisherPage
import me.meeshy.sdk.model.packs.PublisherShopsResponse
import me.meeshy.sdk.net.routes.ApiRoutesPublishers
import retrofit2.Retrofit
import retrofit2.http.GET
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Le créateur d'un pack (#16274, #16433, #24020) — miroir de `PublishersEndpoint` d'iOS : sa page (identité, site,
 * profil qui l'édite) et ses trois boutiques (stickers, décorations, achievements), chacune avec ses exemples.
 */
interface PackPublisherApi {
    @GET(ApiRoutesPublishers.BY_SLUG_PAGE)
    suspend fun page(@Path("slug") slug: String): ApiResponse<PackPublisherPage>

    /** `?shops=stickers,achievements` réduit ; `null` = toutes. Un ancien serveur répond 404 (repli : la vitrine unique). */
    @GET(ApiRoutesPublishers.BY_SLUG_SHOPS)
    suspend fun shops(@Path("slug") slug: String, @Query("shops") shops: String? = null): ApiResponse<PublisherShopsResponse>
}

@Module
@InstallIn(SingletonComponent::class)
object PackPublisherApiModule {
    @Provides
    @Singleton
    fun providePackPublisherApi(retrofit: Retrofit): PackPublisherApi = retrofit.create(PackPublisherApi::class.java)
}
