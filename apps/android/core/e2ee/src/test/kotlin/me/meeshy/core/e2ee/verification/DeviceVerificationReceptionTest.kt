package me.meeshy.core.e2ee.verification

import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

/**
 * #19189 — La validation À LA RÉCEPTION (spec 2026-11-17 § 4.8), miroir de `readVerificationMessage`
 * (`packages/shared/encryption/device-verification/messages.ts`) : une autre version se refuse par `cancel(unsupported)`,
 * une forme fausse ou un champ qui évoque une clé privée par `cancel(unexpected-message)`, un `request` / `accept` d'un autre
 * compte, de moi-même ou d'une autre génération que celle que le relais a vérifiée aussi, et le message d'un tiers à la
 * transaction est IGNORÉ (ni annulation, ni échec compté).
 */
class DeviceVerificationReceptionTest {

    private fun repositoryFile(path: String): File {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            val candidate = File(dir, path)
            if (candidate.isFile) return candidate
            dir = dir.parentFile
        }
        throw AssertionError("Fichier partagé introuvable : $path")
    }

    private val vector: JsonObject = Json.parseToJsonElement(
        repositoryFile("packages/shared/fixtures/e2ee-device-verification/sas-v1.vectors.json").readText(),
    ).jsonObject["vectors"]!!.jsonArray.first().jsonObject

    private val wire = vector.getValue("wire").jsonObject

    private fun descriptor(o: JsonObject) = VerificationDescriptor(
        userId = o.getValue("userId").jsonPrimitive.content,
        deviceId = o.getValue("deviceId").jsonPrimitive.int,
        registrationId = o.getValue("registrationId").jsonPrimitive.int,
        identityKey = o.getValue("identityKey").jsonPrimitive.content,
        platform = o.getValue("platform").jsonPrimitive.content,
        label = o["label"]?.jsonPrimitive?.content,
    )

    private val initiator = descriptor(vector.getValue("input").jsonObject.getValue("initiator").jsonObject)
    private val responder = descriptor(vector.getValue("input").jsonObject.getValue("responder").jsonObject)
    private val account = initiator.userId
    private fun generationOf(d: VerificationDescriptor) = DeviceGenerationRef(d.deviceId, d.registrationId)

    private val atResponder = DeviceVerificationReceptionContext(account = account, self = responder, relayedFrom = generationOf(initiator))
    private val atInitiator = DeviceVerificationReceptionContext(account = account, self = initiator, relayedFrom = generationOf(responder))

    private fun refused(reason: DeviceVerificationCancelReason) = DeviceVerificationReading.Refused(reason)

    @Test
    fun theThreeMessagesOfTheVector_areAcceptedWhereTheyArrive() {
        assertThat(DeviceVerificationReception.read(wire.getValue("request"), atResponder))
            .isInstanceOf(DeviceVerificationReading.Accepted::class.java)
        assertThat(DeviceVerificationReception.read(wire.getValue("accept"), atInitiator))
            .isInstanceOf(DeviceVerificationReading.Accepted::class.java)
        assertThat(DeviceVerificationReception.read(wire.getValue("reveal"), atResponder.copy(peer = generationOf(initiator))))
            .isInstanceOf(DeviceVerificationReading.Accepted::class.java)
    }

    @Test
    fun anotherVersion_isAnsweredUnsupported_notUnexpected() {
        val request = wire.getValue("request").jsonObject
        assertThat(DeviceVerificationReception.read(JsonObject(request + ("v" to JsonPrimitive(2))), atResponder))
            .isEqualTo(refused(DeviceVerificationCancelReason.UNSUPPORTED))
        assertThat(DeviceVerificationReception.read(JsonObject(request + ("v" to JsonPrimitive("1"))), atResponder))
            .isEqualTo(refused(DeviceVerificationCancelReason.UNSUPPORTED))
    }

    @Test
    fun aFieldNamedLikeAPrivateKey_isUnexpected_evenUnderAnotherVersion() {
        val request = wire.getValue("request").jsonObject
        val from = request.getValue("from").jsonObject
        val leaking = JsonObject(request + ("v" to JsonPrimitive(2)) + ("from" to JsonObject(from + ("identityPrivateKey" to JsonPrimitive("AAAA")))))
        assertThat(DeviceVerificationReception.read(leaking, atResponder)).isEqualTo(refused(DeviceVerificationCancelReason.UNEXPECTED_MESSAGE))
    }

    @Test
    fun aMalformedMessage_isUnexpected() {
        val reveal = wire.getValue("reveal").jsonObject
        assertThat(DeviceVerificationReception.read(JsonObject(reveal + ("nonce" to JsonPrimitive("AAAA"))), atResponder))
            .isEqualTo(refused(DeviceVerificationCancelReason.UNEXPECTED_MESSAGE))
    }

    @Test
    fun aRequestOfAnotherAccount_ofMyself_orNotFromTheRelayedGeneration_isUnexpected() {
        val request = wire.getValue("request")
        val otherAccount = atResponder.copy(account = "6745a1b2c3d4e5f60123ffff")
        assertThat(DeviceVerificationReception.read(request, otherAccount)).isEqualTo(refused(DeviceVerificationCancelReason.UNEXPECTED_MESSAGE))
        val myself = atResponder.copy(self = responder.copy(deviceId = initiator.deviceId))
        assertThat(DeviceVerificationReception.read(request, myself)).isEqualTo(refused(DeviceVerificationCancelReason.UNEXPECTED_MESSAGE))
        val elsewhere = atResponder.copy(relayedFrom = DeviceGenerationRef(initiator.deviceId, initiator.registrationId + 1))
        assertThat(DeviceVerificationReception.read(request, elsewhere)).isEqualTo(refused(DeviceVerificationCancelReason.UNEXPECTED_MESSAGE))
    }

    @Test
    fun aMessageOfAThirdGenerationInAnOpenTransaction_isIgnored() {
        val third = atResponder.copy(relayedFrom = DeviceGenerationRef(9, 777), peer = generationOf(initiator))
        assertThat(DeviceVerificationReception.read(wire.getValue("reveal"), third)).isEqualTo(DeviceVerificationReading.Ignored)
    }

    @Test
    fun aServedMessageOfAFutureVersion_staysInThePage_soItCanBeAnsweredAndAcknowledged() {
        val future = JsonObject(wire.getValue("request").jsonObject + ("v" to JsonPrimitive(2)))
        val served = ServedDeviceVerification.decodeAll(
            JsonArray(
                listOf(
                    buildJsonObject {
                        put("id", JsonPrimitive("6745a1b2c3d4e5f601234998"))
                        put("relayedFrom", buildJsonObject { put("deviceId", JsonPrimitive(1)); put("registrationId", JsonPrimitive(4211)) })
                        put("message", future)
                        put("createdAt", JsonPrimitive("2026-12-07T10:00:00.000Z"))
                    },
                ),
            ),
        )
        val item = served.single()
        assertThat(item.message).isNull()
        assertThat(item.raw).isEqualTo(future)
        assertThat(item.read(account = account, self = responder))
            .isEqualTo(refused(DeviceVerificationCancelReason.UNSUPPORTED))
    }
}
