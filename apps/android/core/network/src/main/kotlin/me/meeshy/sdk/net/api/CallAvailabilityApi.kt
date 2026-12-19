package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.callavailability.CallAvailabilityClearAckWire
import me.meeshy.sdk.model.callavailability.CallAvailabilityMineWire
import me.meeshy.sdk.model.callavailability.CallAvailabilityPersonSettingsBody
import me.meeshy.sdk.model.callavailability.CallAvailabilityPersonSettingsWire
import me.meeshy.sdk.model.callavailability.CallAvailabilitySetAckWire
import me.meeshy.sdk.model.callavailability.CallAvailabilitySetBody
import me.meeshy.sdk.model.callavailability.CallAvailabilitySnapshotWire
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.routes.ApiRoutesMe
import me.meeshy.sdk.net.routes.ApiRoutesRelations
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PUT
import retrofit2.http.Path

/**
 * « Dispo pour un appel » (#18743) — les routes REST du contrat (`routes/me/call-availability.ts`,
 * `routes/relations/call-availability.ts`), adressées par les registres GÉNÉRÉS [ApiRoutesMe] / [ApiRoutesRelations].
 */
interface CallAvailabilityApi {
    /** La pose : une durée FERMÉE et le fuseau IANA de l'appareil. */
    @PUT(ApiRoutesMe.CALL_AVAILABILITY)
    suspend fun set(@Body body: CallAvailabilitySetBody): ApiResponse<CallAvailabilitySetAckWire>

    /** « Plus dispo ». */
    @DELETE(ApiRoutesMe.CALL_AVAILABILITY)
    suspend fun clear(): ApiResponse<CallAvailabilityClearAckWire>

    /** MON statut, relu sur chacun de mes appareils. */
    @GET(ApiRoutesMe.CALL_AVAILABILITY)
    suspend fun mine(): ApiResponse<CallAvailabilityMineWire>

    /** Le rattrapage à chaque (re)connexion : les statuts qu'on me sert. */
    @GET(ApiRoutesRelations.CALL_AVAILABILITY)
    suspend fun snapshot(): ApiResponse<CallAvailabilitySnapshotWire>

    /** Ce que je montre à cette personne. */
    @GET(ApiRoutesRelations.BY_USER_ID_CALL_AVAILABILITY_SETTINGS)
    suspend fun personSettings(@Path("userId") userId: String): ApiResponse<CallAvailabilityPersonSettingsWire>

    @PUT(ApiRoutesRelations.BY_USER_ID_CALL_AVAILABILITY_SETTINGS)
    suspend fun setPersonSettings(
        @Path("userId") userId: String,
        @Body body: CallAvailabilityPersonSettingsBody,
    ): ApiResponse<CallAvailabilityPersonSettingsWire>
}

/** L'interface REST de « dispo pour un appel » ([CallAvailabilityApi]), sur le client authentifié partagé. */
@Module
@InstallIn(SingletonComponent::class)
internal object CallAvailabilityRoutesModule {
    @Provides
    fun providesCallAvailabilityApi(api: MeeshyApi): CallAvailabilityApi = api.service(CallAvailabilityApi::class.java)
}
