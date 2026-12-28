package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.routes.ApiRoutesIntegrations
import retrofit2.http.GET

/** Les clés des services tiers que l'appareil appelle lui-même (#22989). Leur réponse ne se journalise jamais. */
interface IntegrationsApi {
    @GET(ApiRoutesIntegrations.ROOT)
    suspend fun integrations(): ApiResponse<JsonObject>
}

@Module
@InstallIn(SingletonComponent::class)
internal object IntegrationsRoutesModule {
    @Provides
    fun providesIntegrationsApi(api: MeeshyApi): IntegrationsApi = api.service(IntegrationsApi::class.java)
}
