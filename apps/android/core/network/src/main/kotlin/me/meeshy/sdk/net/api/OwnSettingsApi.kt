package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.relation.GroupedOwnSettingsWire
import me.meeshy.sdk.net.routes.ApiRoutesMe
import retrofit2.Retrofit
import retrofit2.http.GET
import retrofit2.http.Query

/** Les réglages de partage de MON téléphone, en une réponse (#26646). */
interface OwnSettingsApi {
    /** [domains] : les noms de `OwnSettingsDomain`, séparés par des virgules. Une passerelle plus ancienne répond 404. */
    @GET(ApiRoutesMe.DEVICE_SETTINGS)
    suspend fun grouped(@Query("domains") domains: String): ApiResponse<GroupedOwnSettingsWire>
}

@Module
@InstallIn(SingletonComponent::class)
object OwnSettingsApiModule {
    @Provides
    @Singleton
    fun provideOwnSettingsApi(retrofit: Retrofit): OwnSettingsApi = retrofit.create(OwnSettingsApi::class.java)
}
