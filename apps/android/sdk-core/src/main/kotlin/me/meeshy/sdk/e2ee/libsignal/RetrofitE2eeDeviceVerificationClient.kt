package me.meeshy.sdk.e2ee.libsignal

import javax.inject.Inject
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import me.meeshy.core.e2ee.device.E2eeDeviceVerificationClient
import me.meeshy.core.e2ee.verification.DeviceVerificationMessage
import me.meeshy.core.e2ee.verification.DeviceVerificationPage
import me.meeshy.core.e2ee.verification.DeviceVerificationRelayBodies
import me.meeshy.core.e2ee.verification.DeviceVerificationSent
import me.meeshy.core.e2ee.verification.DeviceVerificationTarget
import me.meeshy.core.e2ee.wire.E2eeJson
import me.meeshy.core.e2ee.wire.E2eeRemoteException
import me.meeshy.sdk.net.api.E2eeDeviceVerificationApi
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.ResponseBody
import retrofit2.Response

/**
 * Le client du relais de la confirmation d'un appareil sur le client authentifié partagé (`e2ee-device-trust.ts`, § 5.2).
 * Corps BRUTS : la validation des messages est celle de `DeviceVerificationMessages`, jamais une coercition de désérialiseur
 * (un message corrigé changerait les octets que deux appareils comparent). Une réponse que le contrat ne décrit pas est un
 * refus `MALFORMED_RESPONSE`, pas une valeur par défaut.
 */
internal class RetrofitE2eeDeviceVerificationClient @Inject constructor(private val routes: E2eeDeviceVerificationApi) : E2eeDeviceVerificationClient {

    override suspend fun send(to: DeviceVerificationTarget, message: DeviceVerificationMessage): DeviceVerificationSent {
        val response = routes.send(body(DeviceVerificationRelayBodies.send(to, message)))
        return DeviceVerificationRelayBodies.decodeSent(dataElement(response)) ?: throw malformed(response)
    }

    override suspend fun list(after: String?): DeviceVerificationPage {
        val response = routes.list(after)
        return DeviceVerificationRelayBodies.decodePage(dataElement(response)) ?: throw malformed(response)
    }

    override suspend fun acknowledge(ids: List<String>): Int {
        val response = routes.acknowledge(body(DeviceVerificationRelayBodies.ack(ids)))
        return DeviceVerificationRelayBodies.decodeAcknowledged(dataElement(response)) ?: throw malformed(response)
    }

    private fun body(json: JsonObject): RequestBody = json.toString().toRequestBody(JSON)

    private fun malformed(response: Response<ResponseBody>) = E2eeRemoteException("MALFORMED_RESPONSE", response.code())

    private fun dataElement(response: Response<ResponseBody>): JsonElement {
        if (!response.isSuccessful) throw E2eeRemoteException.fromResponse(response.code(), response.errorBody()?.use { it.string() })
        val raw = response.body()?.use { it.string() } ?: throw E2eeRemoteException("EMPTY_RESPONSE", response.code())
        val envelope = E2eeJson.parseToJsonElement(raw) as? JsonObject ?: throw malformed(response)
        return envelope["data"] ?: throw E2eeRemoteException("MISSING_DATA", response.code())
    }

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()
    }
}
