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

/** #19189 — Les corps du relais : ce qu'Android POSTE et ce qu'il lit de la réponse (`e2ee-device-trust.ts`, § 5.2). */
class DeviceVerificationRelayBodiesTest {
    private val reveal = DeviceVerificationMessage.Reveal(
        tx = "js9ZfbnKQkUsjRiSP4MDWw==",
        nonce = "13vRSr/ImbfoGL9yPZZNukWf0MEbsYAlyRDNxyUe3e0=",
    )

    @Test
    fun theSendBody_namesEveryOtherDevice_orOneGeneration() {
        val others = DeviceVerificationRelayBodies.send(DeviceVerificationTarget.Others, reveal)
        assertThat(others["to"]).isEqualTo(JsonPrimitive("others"))
        assertThat(others["message"]).isEqualTo(DeviceVerificationMessages.encode(reveal))
        val one = DeviceVerificationRelayBodies.send(DeviceVerificationTarget.Generation(DeviceGenerationRef(2, 9054)), reveal)
        assertThat(one["to"]).isEqualTo(buildJsonObject { put("deviceId", JsonPrimitive(2)); put("registrationId", JsonPrimitive(9054)) })
    }

    @Test
    fun theSentAck_keepsIdsAndRecipients_andRefusesAMalformedOne() {
        val data = buildJsonObject {
            put("ids", kotlinx.serialization.json.JsonArray(listOf(JsonPrimitive("6745a1b2c3d4e5f601234999"))))
            put("recipients", kotlinx.serialization.json.JsonArray(listOf(buildJsonObject { put("deviceId", JsonPrimitive(1)); put("registrationId", JsonPrimitive(4211)) })))
        }
        val sent = DeviceVerificationRelayBodies.decodeSent(data)
        assertThat(sent?.ids).containsExactly("6745a1b2c3d4e5f601234999")
        assertThat(sent?.recipients).containsExactly(DeviceGenerationRef(1, 4211))
        assertThat(DeviceVerificationRelayBodies.decodeSent(JsonPrimitive("x"))).isNull()
    }

    @Test
    fun thePage_keepsTheCursor_andAckBodyListsTheIds() {
        val page = DeviceVerificationRelayBodies.decodePage(
            buildJsonObject {
                put("verifications", kotlinx.serialization.json.JsonArray(emptyList()))
                put("nextCursor", kotlinx.serialization.json.JsonNull)
            },
        )
        assertThat(page?.verifications).isEmpty()
        assertThat(page?.nextCursor).isNull()
        assertThat(DeviceVerificationRelayBodies.ack(listOf("a", "b"))["ids"].toString()).isEqualTo("[\"a\",\"b\"]")
        assertThat(DeviceVerificationRelayBodies.decodeAcknowledged(buildJsonObject { put("acknowledged", JsonPrimitive(2)) })).isEqualTo(2)
    }

    /** Un identifiant servi part ensuite dans `ack` (`ids` : ObjectId minuscules) : un seul mauvais ferait refuser le lot entier. */
    @Test
    fun theSentAck_refusesAnIdOrARecipientTheRelayCouldNotHaveServed() {
        fun sent(id: String, deviceId: Int) = buildJsonObject {
            put("ids", kotlinx.serialization.json.JsonArray(listOf(JsonPrimitive(id))))
            put("recipients", kotlinx.serialization.json.JsonArray(listOf(buildJsonObject { put("deviceId", JsonPrimitive(deviceId)); put("registrationId", JsonPrimitive(4211)) })))
        }
        assertThat(DeviceVerificationRelayBodies.decodeSent(sent("6745A1B2C3D4E5F601234999", 1))).isNull()
        assertThat(DeviceVerificationRelayBodies.decodeSent(sent("6745a1b2c3d4e5f601234999", 0))).isNull()
    }

    /** Le curseur repart en `?after=` (ObjectId minuscule) : un curseur hors forme ferait refuser chaque page suivante. */
    @Test
    fun aCursorTheRelayCouldNotHaveServed_isDropped() {
        val page = DeviceVerificationRelayBodies.decodePage(
            buildJsonObject {
                put("verifications", kotlinx.serialization.json.JsonArray(emptyList()))
                put("nextCursor", JsonPrimitive("not-a-cursor"))
            },
        )
        assertThat(page?.nextCursor).isNull()
    }
}
