package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.sleep.SleepConsentGrantBody
import me.meeshy.sdk.model.sleep.SleepConsentWire
import me.meeshy.sdk.model.sleep.SleepConsentWithdrawBody
import me.meeshy.sdk.model.sleep.SleepPersonSettingsBody
import me.meeshy.sdk.model.sleep.SleepPersonSettingsWire
import me.meeshy.sdk.model.sleep.SleepReportAckWire
import me.meeshy.sdk.model.sleep.SleepReportBody
import me.meeshy.sdk.model.sleep.SleepSnapshotWire
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.routes.ApiRoutesMe
import me.meeshy.sdk.net.routes.ApiRoutesRelations
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/**
 * Le sommeil déduit (#18740) — les routes REST du contrat (`routes/me/device-sleep.ts`, `routes/relations/sleep.ts`),
 * adressées par les registres GÉNÉRÉS [ApiRoutesMe] / [ApiRoutesRelations].
 */
interface SleepApi {
    /** Le rapport de l'appareil : un état, son début, sa source. */
    @POST(ApiRoutesMe.DEVICE_SLEEP)
    suspend fun report(@Body body: SleepReportBody): ApiResponse<SleepReportAckWire>

    /** L'accord GLOBAL et la version du texte en vigueur. */
    @GET(ApiRoutesMe.DEVICE_SLEEP_SETTINGS)
    suspend fun consent(): ApiResponse<SleepConsentWire>

    @PUT(ApiRoutesMe.DEVICE_SLEEP_SETTINGS)
    suspend fun grantConsent(@Body body: SleepConsentGrantBody): ApiResponse<SleepConsentWire>

    @PUT(ApiRoutesMe.DEVICE_SLEEP_SETTINGS)
    suspend fun withdrawConsent(@Body body: SleepConsentWithdrawBody): ApiResponse<SleepConsentWire>

    /** Le rattrapage à chaque (re)connexion : les états qu'on me sert. */
    @GET(ApiRoutesRelations.SLEEP)
    suspend fun snapshot(): ApiResponse<SleepSnapshotWire>

    /** Ce que je partage à cette personne. */
    @GET(ApiRoutesRelations.BY_USER_ID_SLEEP_SETTINGS)
    suspend fun personSettings(@Path("userId") userId: String): ApiResponse<SleepPersonSettingsWire>

    @PUT(ApiRoutesRelations.BY_USER_ID_SLEEP_SETTINGS)
    suspend fun setPersonSettings(@Path("userId") userId: String, @Body body: SleepPersonSettingsBody): ApiResponse<SleepPersonSettingsWire>
}

/** L'interface REST du sommeil ([SleepApi]), sur le client authentifié partagé. */
@Module
@InstallIn(SingletonComponent::class)
internal object SleepRoutesModule {
    @Provides
    fun providesSleepApi(api: MeeshyApi): SleepApi = api.service(SleepApi::class.java)
}
