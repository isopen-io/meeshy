package me.meeshy.core.e2ee.verification

import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Test

/**
 * #19189 — Les cinq messages de comparaison tels que le relais les sert : décodés par la MÊME validation que les schémas
 * de `packages/shared/types/e2ee-device-trust.ts` (objet strict, base64 canonique, descripteur borné, 2 Kio), ré-encodés
 * sans altération (un relais ne corrige jamais : les octets que deux appareils comparent sont ceux du message).
 */
class DeviceVerificationWireTest {

    private fun repositoryFile(path: String): File {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            val candidate = File(dir, path)
            if (candidate.isFile) return candidate
            dir = dir.parentFile
        }
        throw AssertionError("Fichier partagé introuvable : $path")
    }

    private val wire: JsonObject = Json.parseToJsonElement(
        repositoryFile("packages/shared/fixtures/e2ee-device-verification/sas-v1.vectors.json").readText(),
    ).jsonObject["vectors"]!!.jsonArray.first().jsonObject["wire"]!!.jsonObject

    @Test
    fun requestAcceptAndReveal_decodeToTheirTypeAndReEncodeIdentically() {
        listOf("request", "accept", "reveal").forEach { type ->
            val element = wire.getValue(type).jsonObject
            val message = DeviceVerificationMessages.decode(element)
            assertThat(message).isNotNull()
            assertThat(message!!.type).isEqualTo(type)
            assertThat(DeviceVerificationMessages.encode(message)).isEqualTo(element)
        }
    }

    @Test
    fun methodAndCancel_roundTrip() {
        val tx = wire.getValue("reveal").jsonObject.getValue("tx")
        val method = buildJsonObject { put("v", JsonPrimitive(1)); put("type", JsonPrimitive("method")); put("tx", tx); put("method", JsonPrimitive("decimal")) }
        val cancel = buildJsonObject { put("v", JsonPrimitive(1)); put("type", JsonPrimitive("cancel")); put("tx", tx); put("reason", JsonPrimitive("user-denied")) }
        listOf(method, cancel).forEach {
            assertThat(DeviceVerificationMessages.encode(DeviceVerificationMessages.decode(it)!!)).isEqualTo(it)
        }
    }

    @Test
    fun aMessageOfAFutureVersionOrWithAnExtraKeyOrAnUnknownReason_isRefused() {
        val reveal = wire.getValue("reveal").jsonObject
        assertThat(DeviceVerificationMessages.decode(JsonObject(reveal + ("v" to JsonPrimitive(2))))).isNull()
        assertThat(DeviceVerificationMessages.decode(JsonObject(reveal + ("extra" to JsonPrimitive("x"))))).isNull()
        val cancel = buildJsonObject {
            put("v", JsonPrimitive(1)); put("type", JsonPrimitive("cancel")); put("tx", reveal.getValue("tx")); put("reason", JsonPrimitive("because"))
        }
        assertThat(DeviceVerificationMessages.decode(cancel)).isNull()
    }

    @Test
    fun aRequestWithAnAlteredDescriptor_isRefused() {
        val request = wire.getValue("request").jsonObject
        val from = request.getValue("from").jsonObject
        val upper = JsonObject(from + ("userId" to JsonPrimitive(from.getValue("userId").toString().trim('"').uppercase())))
        assertThat(DeviceVerificationMessages.decode(JsonObject(request + ("from" to upper)))).isNull()
        val noMethods = JsonObject(request + ("methods" to kotlinx.serialization.json.JsonArray(emptyList())))
        assertThat(DeviceVerificationMessages.decode(noMethods)).isNull()
    }

    @Test
    fun aServedList_keepsEachWellFormedMessage_andDropsTheOthersWithoutBlockingTheRest() {
        val good = buildJsonObject {
            put("id", JsonPrimitive("6745a1b2c3d4e5f601234999"))
            put("relayedFrom", buildJsonObject { put("deviceId", JsonPrimitive(1)); put("registrationId", JsonPrimitive(4211)) })
            put("message", wire.getValue("request"))
            put("createdAt", JsonPrimitive("2026-12-07T10:00:00.000Z"))
        }
        val bad = JsonObject(good + ("id" to JsonPrimitive("NOT-AN-ID")))
        val served = ServedDeviceVerification.decodeAll(kotlinx.serialization.json.JsonArray(listOf(bad, good)))
        assertThat(served.map { it.id }).containsExactly("6745a1b2c3d4e5f601234999")
        assertThat(served.single().relayedFrom).isEqualTo(DeviceGenerationRef(1, 4211))
    }
}
