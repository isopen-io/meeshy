package me.meeshy.sdk.e2ee.libsignal

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import me.meeshy.core.e2ee.verification.DeviceVerificationMessage
import me.meeshy.core.e2ee.verification.DeviceVerificationTarget
import me.meeshy.core.e2ee.wire.E2eeRemoteException
import me.meeshy.sdk.net.api.E2eeDeviceVerificationApi
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okhttp3.ResponseBody
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Test
import retrofit2.Response

/**
 * #19189 — Le client du relais de la confirmation d'un appareil, tel qu'il parle à la passerelle
 * (`services/gateway/src/routes/e2ee-device-trust.ts`) : `ack` borne `ids` à 1…200 (`deviceVerificationAckSchema`), et
 * une réponse que le contrat ne décrit pas est un refus typé, jamais une exception de désérialiseur.
 */
class RetrofitE2eeDeviceVerificationClientTest {

    private class FakeRoutes(private val reply: (String) -> String) : E2eeDeviceVerificationApi {
        val acknowledged = mutableListOf<List<String>>()

        private fun ok(body: String): Response<ResponseBody> = Response.success(body.toResponseBody("application/json".toMediaType()))

        override suspend fun send(body: RequestBody): Response<ResponseBody> = ok(reply("send"))

        override suspend fun list(after: String?): Response<ResponseBody> = ok(reply("list"))

        override suspend fun acknowledge(body: RequestBody): Response<ResponseBody> {
            val text = Buffer().also { body.writeTo(it) }.readUtf8()
            val ids = Json.parseToJsonElement(text).jsonObject.getValue("ids").jsonArray.map { it.toString().trim('"') }
            acknowledged += ids
            return ok("""{"success":true,"data":{"acknowledged":${ids.size}}}""")
        }
    }

    private fun id(n: Int) = "6745a1b2c3d4e5f6%08x".format(n)

    @Test
    fun acknowledgingNothing_sendsNoRequest() = runTest {
        val routes = FakeRoutes { error("aucun appel attendu") }

        val count = RetrofitE2eeDeviceVerificationClient(routes).acknowledge(emptyList())

        assertThat(count).isEqualTo(0)
        assertThat(routes.acknowledged).isEmpty()
    }

    @Test
    fun acknowledgingMoreThanTheRelayAccepts_splitsTheIdsIntoBatchesOfTwoHundred() = runTest {
        val routes = FakeRoutes { error("aucun autre appel attendu") }
        val ids = (1..250).map(::id)

        val count = RetrofitE2eeDeviceVerificationClient(routes).acknowledge(ids)

        assertThat(count).isEqualTo(250)
        assertThat(routes.acknowledged.map { it.size }).containsExactly(200, 50).inOrder()
        assertThat(routes.acknowledged.flatten()).isEqualTo(ids)
    }

    @Test
    fun aSuccessBodyThatIsNotJson_isATypedRefusal() = runTest {
        val routes = FakeRoutes { "<html>portail captif</html>" }
        val reveal = DeviceVerificationMessage.Reveal(tx = "js9ZfbnKQkUsjRiSP4MDWw==", nonce = "13vRSr/ImbfoGL9yPZZNukWf0MEbsYAlyRDNxyUe3e0=")

        val refusal = runCatching { RetrofitE2eeDeviceVerificationClient(routes).send(DeviceVerificationTarget.Others, reveal) }.exceptionOrNull()

        assertThat(refusal).isInstanceOf(E2eeRemoteException::class.java)
        assertThat((refusal as E2eeRemoteException).code).isEqualTo("MALFORMED_RESPONSE")
    }
}
