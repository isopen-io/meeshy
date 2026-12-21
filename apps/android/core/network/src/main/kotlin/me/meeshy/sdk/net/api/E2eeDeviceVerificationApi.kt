package me.meeshy.sdk.net.api

import me.meeshy.sdk.net.routes.ApiRoutesE2Ee
import okhttp3.RequestBody
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Query

/**
 * Le relais de la confirmation d'un appareil par code (`services/gateway/src/routes/e2ee-device-trust.ts`, spec
 * 2026-11-17 § 5.2, #19189) : déposer un message de comparaison pour mes autres appareils, lire ceux qui sont adressés à
 * CETTE génération, retirer ceux qu'elle a traités.
 *
 * Corps BRUTS dans les deux sens : la validation des messages est `DeviceVerificationMessages` (`:core:e2ee`), jamais la
 * coercition de `MeeshyApi.json` — un message « corrigé » changerait les octets que deux appareils comparent. Un refus garde
 * son corps entier (`code` stable, `Retry-After` en en-tête).
 */
interface E2eeDeviceVerificationApi {
    @POST(ApiRoutesE2Ee.DEVICES_SELF_VERIFICATIONS)
    suspend fun send(@Body body: RequestBody): Response<ResponseBody>

    @GET(ApiRoutesE2Ee.DEVICES_SELF_VERIFICATIONS)
    suspend fun list(@Query("after") after: String?): Response<ResponseBody>

    @POST(ApiRoutesE2Ee.DEVICES_SELF_VERIFICATIONS_ACK)
    suspend fun acknowledge(@Body body: RequestBody): Response<ResponseBody>
}
