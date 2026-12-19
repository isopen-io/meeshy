package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.localtime.LocalTimeAckWire
import me.meeshy.sdk.model.localtime.LocalTimeEmitterSettingsBody
import me.meeshy.sdk.model.localtime.LocalTimeEmitterSettingsWire
import me.meeshy.sdk.model.localtime.LocalTimeReportBody
import me.meeshy.sdk.model.localtime.LocalTimeSnapshotWire
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.routes.ApiRoutesMe
import me.meeshy.sdk.net.routes.ApiRoutesRelations
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PUT

/**
 * L'heure locale d'un Ami (#18739) — les routes REST du contrat (`routes/me/device-time-zone.ts`,
 * `routes/relations/local-time.ts`), adressées par les registres GÉNÉRÉS [ApiRoutesMe] / [ApiRoutesRelations].
 */
interface LocalTimeApi {
    /** Le rapport de l'appareil : un identifiant IANA, et rien d'autre. */
    @PUT(ApiRoutesMe.DEVICE_TIME_ZONE)
    suspend fun report(@Body body: LocalTimeReportBody): ApiResponse<LocalTimeAckWire>

    /** « Partager mon heure locale avec mes Amis », pour tous. */
    @GET(ApiRoutesMe.DEVICE_TIME_ZONE_SETTINGS)
    suspend fun emitterSettings(): ApiResponse<LocalTimeEmitterSettingsWire>

    @PUT(ApiRoutesMe.DEVICE_TIME_ZONE_SETTINGS)
    suspend fun setEmitterSettings(@Body body: LocalTimeEmitterSettingsBody): ApiResponse<LocalTimeEmitterSettingsWire>

    /** Le rattrapage à chaque (re)connexion : les fuseaux qu'on me sert. */
    @GET(ApiRoutesRelations.LOCAL_TIMES)
    suspend fun snapshot(): ApiResponse<LocalTimeSnapshotWire>
}

/** L'interface REST de l'heure locale ([LocalTimeApi]), sur le client authentifié partagé. */
@Module
@InstallIn(SingletonComponent::class)
internal object LocalTimeRoutesModule {
    @Provides
    fun providesLocalTimeApi(api: MeeshyApi): LocalTimeApi = api.service(LocalTimeApi::class.java)
}
