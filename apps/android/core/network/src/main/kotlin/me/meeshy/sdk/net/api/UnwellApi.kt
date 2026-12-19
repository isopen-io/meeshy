package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.unwell.UnwellClearAckWire
import me.meeshy.sdk.model.unwell.UnwellConsentGrantBody
import me.meeshy.sdk.model.unwell.UnwellConsentWire
import me.meeshy.sdk.model.unwell.UnwellConsentWithdrawBody
import me.meeshy.sdk.model.unwell.UnwellDeclareAckWire
import me.meeshy.sdk.model.unwell.UnwellDeclareBody
import me.meeshy.sdk.model.unwell.UnwellPersonSettingsBody
import me.meeshy.sdk.model.unwell.UnwellPersonSettingsWire
import me.meeshy.sdk.model.unwell.UnwellSnapshotWire
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.routes.ApiRoutesMe
import me.meeshy.sdk.net.routes.ApiRoutesRelations
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/**
 * « Je ne me sens pas bien » (#18749) — les routes REST du contrat (`routes/me/health-unwell.ts`,
 * `routes/relations/unwell.ts`), adressées par les registres GÉNÉRÉS [ApiRoutesMe] / [ApiRoutesRelations].
 */
interface UnwellApi {
    /** Le geste : un état FERMÉ, rien d'autre. */
    @POST(ApiRoutesMe.HEALTH_UNWELL)
    suspend fun declare(@Body body: UnwellDeclareBody): ApiResponse<UnwellDeclareAckWire>

    /** « Ça va mieux ». */
    @DELETE(ApiRoutesMe.HEALTH_UNWELL)
    suspend fun clear(): ApiResponse<UnwellClearAckWire>

    /** L'accord GLOBAL et la version du texte en vigueur. */
    @GET(ApiRoutesMe.HEALTH_UNWELL_SETTINGS)
    suspend fun consent(): ApiResponse<UnwellConsentWire>

    @PUT(ApiRoutesMe.HEALTH_UNWELL_SETTINGS)
    suspend fun grantConsent(@Body body: UnwellConsentGrantBody): ApiResponse<UnwellConsentWire>

    @PUT(ApiRoutesMe.HEALTH_UNWELL_SETTINGS)
    suspend fun withdrawConsent(@Body body: UnwellConsentWithdrawBody): ApiResponse<UnwellConsentWire>

    /** Le rattrapage à chaque (re)connexion : les états qu'on me sert. */
    @GET(ApiRoutesRelations.UNWELL)
    suspend fun snapshot(): ApiResponse<UnwellSnapshotWire>

    /** Ce que je partage à cette personne. */
    @GET(ApiRoutesRelations.BY_USER_ID_UNWELL_SETTINGS)
    suspend fun personSettings(@Path("userId") userId: String): ApiResponse<UnwellPersonSettingsWire>

    @PUT(ApiRoutesRelations.BY_USER_ID_UNWELL_SETTINGS)
    suspend fun setPersonSettings(@Path("userId") userId: String, @Body body: UnwellPersonSettingsBody): ApiResponse<UnwellPersonSettingsWire>
}

/** L'interface REST de « je ne me sens pas bien » ([UnwellApi]), sur le client authentifié partagé. */
@Module
@InstallIn(SingletonComponent::class)
internal object UnwellRoutesModule {
    @Provides
    fun providesUnwellApi(api: MeeshyApi): UnwellApi = api.service(UnwellApi::class.java)
}
