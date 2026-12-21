package me.meeshy.core.e2ee.verification

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import java.util.Base64
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

/**
 * #19189 — Android calcule la comparaison d'un appareil EXACTEMENT comme les vecteurs communs
 * (`packages/shared/fixtures/e2ee-device-verification/sas-v1.vectors.json`, spec 2026-11-17 § 4) : mêmes octets de
 * descripteur, même engagement, même transcription, même code (émojis et décimal) et même accusé, mêmes refus.
 */
class DeviceVerificationVectorsTest {

    private fun repositoryFile(path: String): File {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            val candidate = File(dir, path)
            if (candidate.isFile) return candidate
            dir = dir.parentFile
        }
        throw AssertionError("Fichier partagé introuvable : $path")
    }

    private val vectors = Json.parseToJsonElement(
        repositoryFile("packages/shared/fixtures/e2ee-device-verification/sas-v1.vectors.json").readText(),
    ).jsonObject

    private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.content
    private fun JsonObject.obj(key: String) = getValue(key).jsonObject
    private fun JsonObject.rows(key: String) = getValue(key).jsonArray.map { it.jsonObject }
    private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
    private fun b64(text: String): ByteArray = Base64.getDecoder().decode(text)
    private fun b64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)

    private fun descriptor(o: JsonObject) = VerificationDescriptor(
        userId = o.text("userId"),
        deviceId = o.getValue("deviceId").jsonPrimitive.int,
        registrationId = o.getValue("registrationId").jsonPrimitive.int,
        identityKey = o.text("identityKey"),
        platform = o.text("platform"),
        label = o["label"]?.jsonPrimitive?.content,
    )

    private fun inputs(input: JsonObject) = VerificationInputs(
        tx = b64(input.text("tx")),
        initiator = descriptor(input.obj("initiator")),
        initiatorNonce = b64(input.text("initiatorNonce")),
        responder = descriptor(input.obj("responder")),
        responderNonce = b64(input.text("responderNonce")),
    )

    @Test
    fun everyVector_derivesTheSameBytesCodeAndAcknowledgement() {
        vectors.rows("vectors").forEach { case ->
            val name = case.text("name")
            val expected = case.obj("expected")
            val out = DeviceVerificationSas.derive(inputs(case.obj("input")))
            assertWithMessage(name).that(hex(out.initiatorDescriptor)).isEqualTo(expected.text("initiatorDescriptorHex"))
            assertWithMessage(name).that(hex(out.responderDescriptor)).isEqualTo(expected.text("responderDescriptorHex"))
            assertWithMessage(name).that(b64(out.commitment)).isEqualTo(expected.text("commitment"))
            assertWithMessage(name).that(hex(out.transcriptSha256)).isEqualTo(expected.text("transcriptSha256Hex"))
            assertWithMessage(name).that(hex(out.okm)).isEqualTo(expected.text("hkdfOutputHex"))
            assertWithMessage(name).that(hex(out.code)).isEqualTo(expected.text("sasBytesHex"))
            assertWithMessage(name).that(SasRendering.emojiIndexes(out.code))
                .isEqualTo(expected.getValue("emojiIndexes").jsonArray.map { it.jsonPrimitive.int })
            assertWithMessage(name).that(SasRendering.decimal(out.code))
                .isEqualTo(expected.getValue("decimal").jsonArray.map { it.jsonPrimitive.int })
            val ack = expected.obj("ack")
            assertWithMessage(name).that(hex(out.ack)).isEqualTo(ack.text("bytesHex"))
            assertWithMessage(name).that(SasRendering.ackEmojiIndexes(out.ack))
                .isEqualTo(ack.getValue("emojiIndexes").jsonArray.map { it.jsonPrimitive.int })
            assertWithMessage(name).that(SasRendering.ackDecimal(out.ack)).isEqualTo(ack.getValue("decimal").jsonPrimitive.int)
        }
    }

    @Test
    fun everySubstitutionNegative_changesTheCode() {
        vectors.rows("negatives").filter { it.text("outcome") == "codes-differents" }.forEach { case ->
            val name = case.text("name")
            val reference = vectors.rows("vectors").first { it.text("name") == case.text("mustDifferFrom") }
            val out = DeviceVerificationSas.derive(inputs(case.obj("input")))
            assertWithMessage(name).that(hex(out.code)).isEqualTo(case.obj("expected").text("sasBytesHex"))
            assertWithMessage(name).that(hex(out.code)).isNotEqualTo(reference.obj("expected").text("sasBytesHex"))
        }
    }

    @Test
    fun everyCommitmentNegative_doesNotOpenTheCommitment() {
        vectors.rows("negatives").filter { it.text("outcome") == "annuler:commitment-mismatch" }.forEach { case ->
            val name = case.text("name")
            val input = case.obj("input")
            val base = inputs(input)
            val commitment = b64(case.obj("expected").text("commitment"))
            val received = input["receivedInitiator"]?.jsonObject?.let { descriptor(it) } ?: base.initiator
            val nonce = input["revealedNonce"]?.jsonPrimitive?.content?.let { b64(it) } ?: base.initiatorNonce
            val tx = input["replayedUnderTx"]?.jsonPrimitive?.content?.let { b64(it) } ?: base.tx
            assertWithMessage(name).that(DeviceVerificationSas.opensCommitment(tx, received, nonce, commitment)).isFalse()
            assertWithMessage(name).that(DeviceVerificationSas.opensCommitment(base.tx, base.initiator, base.initiatorNonce, commitment)).isTrue()
        }
    }

    @Test
    fun everyFormNegative_isRefusedBeforeAnyComputation() {
        vectors.rows("negatives").filter { it.text("outcome") == "refus:unexpected-message" }.forEach { case ->
            val name = case.text("name")
            val input = case.obj("input")
            val refusedField = case.obj("expected").text("refusedField").takeIf { case.obj("expected").containsKey("refusedField") }
            input["from"]?.jsonObject?.let { from ->
                val problem = DeviceDescriptorCodec.problem(descriptor(from))
                assertWithMessage(name).that(problem).isNotNull()
                refusedField?.let { assertWithMessage(name).that(problem!!.field).isEqualTo(it) }
            }
            input["nonce"]?.jsonPrimitive?.content?.let { nonce ->
                assertWithMessage(name).that(CanonicalBase64.decode(nonce, 32)).isNull()
            }
        }
    }

    @Test
    fun aDescriptorOfAnotherAccount_isNeverMine() {
        val d = descriptor(vectors.rows("vectors").first().obj("input").obj("initiator"))
        assertThat(DeviceDescriptorCodec.isSelf(d, d.copy(deviceId = 9, identityKey = d.identityKey))).isTrue()
        assertThat(DeviceDescriptorCodec.isSelf(d, d.copy(deviceId = 9, identityKey = "BbEC5s559M6oyArI3XSv5mII613l+FmTBmfpy6TKx+x3"))).isFalse()
    }
}
