package me.meeshy.sdk.net.api

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.motion.MotionEmitterSettingsBody
import me.meeshy.sdk.model.motion.MotionEmitterSettingsWire
import me.meeshy.sdk.model.motion.MotionPersonSettingsBody
import me.meeshy.sdk.model.motion.MotionPersonSettingsWire
import me.meeshy.sdk.model.motion.MotionReportAckWire
import me.meeshy.sdk.model.motion.MotionReportBody
import me.meeshy.sdk.model.motion.MotionSnapshotWire
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.routes.ApiRoutesMe
import me.meeshy.sdk.net.routes.ApiRoutesRelations
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/**
 * Le mode de déplacement (#18742) — les routes REST du contrat (`routes/me/device-motion.ts`, `routes/relations/motion.ts`),
 * adressées par les registres GÉNÉRÉS [ApiRoutesMe] / [ApiRoutesRelations].
 */
interface MotionApi {
    /** Le rapport de l'appareil : un mode et son début, jamais une position. */
    @POST(ApiRoutesMe.DEVICE_MOTION)
    suspend fun report(@Body body: MotionReportBody): ApiResponse<MotionReportAckWire>

    /** La coupure GLOBALE : « Partager mon mode de déplacement ». */
    @GET(ApiRoutesMe.DEVICE_MOTION_SETTINGS)
    suspend fun emitterSettings(): ApiResponse<MotionEmitterSettingsWire>

    @PUT(ApiRoutesMe.DEVICE_MOTION_SETTINGS)
    suspend fun setEmitterSettings(@Body body: MotionEmitterSettingsBody): ApiResponse<MotionEmitterSettingsWire>

    /** Le rattrapage à chaque (re)connexion : les modes qu'on me sert. */
    @GET(ApiRoutesRelations.MOTION)
    suspend fun snapshot(): ApiResponse<MotionSnapshotWire>

    /** Ce que je partage à cette personne (refusé sous le Sang). */
    @GET(ApiRoutesRelations.BY_USER_ID_MOTION_SETTINGS)
    suspend fun personSettings(@Path("userId") userId: String): ApiResponse<MotionPersonSettingsWire>

    @PUT(ApiRoutesRelations.BY_USER_ID_MOTION_SETTINGS)
    suspend fun setPersonSettings(@Path("userId") userId: String, @Body body: MotionPersonSettingsBody): ApiResponse<MotionPersonSettingsWire>
}

/** L'interface REST du mode de déplacement ([MotionApi]), sur le client authentifié partagé. */
@Module
@InstallIn(SingletonComponent::class)
internal object MotionRoutesModule {
    @Provides
    fun providesMotionApi(api: MeeshyApi): MotionApi = api.service(MotionApi::class.java)
}
