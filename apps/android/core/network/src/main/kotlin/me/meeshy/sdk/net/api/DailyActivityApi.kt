package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.dailyactivity.DailyActivityConsentGrantBody
import me.meeshy.sdk.model.dailyactivity.DailyActivityConsentWire
import me.meeshy.sdk.model.dailyactivity.DailyActivityConsentWithdrawBody
import me.meeshy.sdk.model.dailyactivity.DailyActivityPersonSettingsBody
import me.meeshy.sdk.model.dailyactivity.DailyActivityPersonSettingsWire
import me.meeshy.sdk.model.dailyactivity.DailyActivityReportAckWire
import me.meeshy.sdk.model.dailyactivity.DailyActivityReportBody
import me.meeshy.sdk.model.dailyactivity.DailyActivitySnapshotWire
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.routes.ApiRoutesMe
import me.meeshy.sdk.net.routes.ApiRoutesRelations
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/**
 * Mes pas du jour (#18750) — les routes REST du contrat (`routes/me/device-activity.ts`, `routes/relations/activity.ts`),
 * adressées par les registres GÉNÉRÉS [ApiRoutesMe] / [ApiRoutesRelations].
 */
interface DailyActivityApi {
    /** Le rapport du podomètre : le jour local, les pas arrondis, le fuseau — rien d'autre. */
    @POST(ApiRoutesMe.DEVICE_ACTIVITY)
    suspend fun report(@Body body: DailyActivityReportBody): ApiResponse<DailyActivityReportAckWire>

    /** L'accord GLOBAL et la version du texte en vigueur. */
    @GET(ApiRoutesMe.DEVICE_ACTIVITY_SETTINGS)
    suspend fun consent(): ApiResponse<DailyActivityConsentWire>

    @PUT(ApiRoutesMe.DEVICE_ACTIVITY_SETTINGS)
    suspend fun grantConsent(@Body body: DailyActivityConsentGrantBody): ApiResponse<DailyActivityConsentWire>

    @PUT(ApiRoutesMe.DEVICE_ACTIVITY_SETTINGS)
    suspend fun withdrawConsent(@Body body: DailyActivityConsentWithdrawBody): ApiResponse<DailyActivityConsentWire>

    /** Le rattrapage à chaque (re)connexion : les états qu'on me sert. */
    @GET(ApiRoutesRelations.ACTIVITY)
    suspend fun snapshot(): ApiResponse<DailyActivitySnapshotWire>

    /** Ce que je partage à cette personne. */
    @GET(ApiRoutesRelations.BY_USER_ID_ACTIVITY_SETTINGS)
    suspend fun personSettings(@Path("userId") userId: String): ApiResponse<DailyActivityPersonSettingsWire>

    @PUT(ApiRoutesRelations.BY_USER_ID_ACTIVITY_SETTINGS)
    suspend fun setPersonSettings(@Path("userId") userId: String, @Body body: DailyActivityPersonSettingsBody): ApiResponse<DailyActivityPersonSettingsWire>
}

/** L'interface REST de mes pas du jour ([DailyActivityApi]), sur le client authentifié partagé. */
@Module
@InstallIn(SingletonComponent::class)
internal object DailyActivityRoutesModule {
    @Provides
    fun providesDailyActivityApi(api: MeeshyApi): DailyActivityApi = api.service(DailyActivityApi::class.java)
}
