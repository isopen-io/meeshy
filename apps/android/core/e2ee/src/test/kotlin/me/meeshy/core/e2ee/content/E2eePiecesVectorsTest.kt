package me.meeshy.core.e2ee.content

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import java.util.Base64
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * #13047 et #12526 — Android lit et écrit les pièces jointes et le lieu scellés EXACTEMENT comme les vecteurs communs
 * (`attachments.vectors.json`, `location.vectors.json`) : mêmes octets canoniques, même lecture tolérante, mêmes refus.
 */
class E2eePiecesVectorsTest {

    private val files = listOf("attachments", "location").map { name ->
        Json.parseToJsonElement(repositoryFile("packages/shared/fixtures/e2ee-content/$name.vectors.json").readText()).jsonObject
    }

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content
    private fun rows(key: String): List<JsonObject> = files.flatMap { file -> file.getValue(key).jsonArray.map { it.jsonObject } }

    private fun origin(case: JsonObject): E2eeEnvelopeOrigin = case.getValue("envelope").jsonObject.let {
        E2eeEnvelopeOrigin(it.text("conversationId"), it.text("senderUserId"), it.getValue("senderDeviceId").jsonPrimitive.int)
    }

    private fun content(value: JsonElement): E2eeContent =
        (E2eePlaintextReader.read(value.toString().toByteArray(Charsets.UTF_8)) as E2eeOpening.Message).content

    /** L'objet attendu, clé par clé, sans passer par le lecteur éprouvé. */
    private fun json(content: E2eeContent): JsonElement =
        Json.parseToJsonElement(canonicalJson.encodeToString(E2eeContent.serializer(), content))

    @Test
    fun everyCase_encodesToTheCanonicalBytes_andOpensAdmitted() {
        val cases = rows("cases")
        assertThat(cases.size).isAtLeast(6)
        cases.forEach { case ->
            val name = case.text("name")
            val read = content(case.getValue("object"))
            assertWithMessage(name).that(read.carriesPieces).isTrue()
            assertWithMessage(name).that(read.encoded().toString(Charsets.UTF_8)).isEqualTo(case.text("canonicalJson"))
            assertWithMessage(name).that(Base64.getEncoder().encodeToString(read.encoded())).isEqualTo(case.text("canonicalBase64"))
            val padded = case.getValue("padded").jsonObject
            val bytes = E2eePadding.padded(read.encoded(), padded.getValue("recipients").jsonPrimitive.int)
            assertWithMessage(name).that(Base64.getEncoder().encodeToString(bytes)).isEqualTo(padded.text("base64"))
            assertWithMessage(name).that(E2eePlaintextReader.open(bytes, origin(case))).isEqualTo(E2eeOpening.Message(read))
        }
    }

    @Test
    fun everyReading_isTolerantExactlyAsTheContractSays() {
        val readings = rows("readings")
        assertThat(readings.size).isAtLeast(11)
        readings.forEach { case ->
            val name = case.text("name")
            val opening = E2eePlaintextReader.open(Base64.getDecoder().decode(case.text("plaintextBase64")), origin(case))
            assertWithMessage(name).that(case.text("verdict")).isEqualTo("admitted")
            assertWithMessage(name).that(opening).isInstanceOf(E2eeOpening.Message::class.java)
            assertWithMessage(name).that(json((opening as E2eeOpening.Message).content)).isEqualTo(json(content(case.getValue("expected"))))
            val expected = case.getValue("expected").jsonObject
            assertWithMessage(name).that(opening.content.attachments != null).isEqualTo("attachments" in expected)
            assertWithMessage(name).that(opening.content.location != null).isEqualTo("location" in expected)
            assertWithMessage(name).that(opening.content.caption).isEqualTo(expected["caption"]?.jsonPrimitive?.content)
        }
    }

    @Test
    fun everyRefusal_isNeverWritten() {
        val refusals = rows("refusals")
        assertThat(refusals).isNotEmpty()
        refusals.forEach { case ->
            val written = runCatching { Json.decodeFromString(E2eeContent.serializer(), case.getValue("object").toString()).encoded() }
            assertWithMessage(case.text("name")).that(written.isFailure).isTrue()
        }
    }

    /** #26446 — chaque restriction que dit le scellé OU la ligne servie s'applique ; `known` dit si l'auteur a parlé. */
    @Test
    fun everyUnion_appliesWhatEitherSideSays() {
        val file = repositoryFile("packages/shared/fixtures/e2ee-content/attachment-protection.vectors.json")
        val unions = Json.parseToJsonElement(file.readText()).jsonObject.getValue("unions").jsonArray.map { it.jsonObject }
        assertThat(unions.size).isAtLeast(14)
        unions.forEach { case ->
            val name = case.text("name")
            val sealed = (case.getValue("sealed") as? JsonObject)?.let { Json.decodeFromString(E2eeAttachmentProtection.serializer(), it.toString()) }
            val served = case.getValue("served").jsonObject
            val expected = case.getValue("expected").jsonObject
            val effective = E2eeAttachmentProtection.effective(
                sealed,
                isViewOnce = served["isViewOnce"]?.jsonPrimitive?.boolean,
                maxViewOnceCount = served["maxViewOnceCount"]?.jsonPrimitive?.int,
                isBlurred = served["isBlurred"]?.jsonPrimitive?.boolean,
                effectFlags = served["effectFlags"]?.jsonPrimitive?.long,
            )
            assertWithMessage(name).that(sealed != null).isEqualTo(expected.getValue("known").jsonPrimitive.boolean)
            assertWithMessage(name).that(effective).isEqualTo(
                E2eeAttachmentProtection(
                    effectFlags = expected.getValue("effectFlags").jsonPrimitive.long,
                    isBlurred = expected.getValue("isBlurred").jsonPrimitive.boolean,
                    isViewOnce = expected.getValue("isViewOnce").jsonPrimitive.boolean,
                    maxViewOnceCount = expected["maxViewOnceCount"]?.jsonPrimitive?.int,
                ),
            )
        }
    }

    private val pointer = E2eeAttachmentPointer(
        contentType = "image/png", digest = "AAAA", id = "64f0c0ffee00000000000a01", key = "AAAA", kind = E2eeAttachmentKind.IMAGE,
        scheme = "client-v1", size = 3,
    )

    private fun compose(text: String?, caption: String?) =
        E2eeContent.compose(text, null, null, "c1", "cid_1", 1, attachments = listOf(pointer), caption = caption)

    @Test
    fun piecesWithoutTheirFallback_areRefused_andWhatShowsIsTheCaption() {
        assertThrows(IllegalArgumentException::class.java) { compose("  ", "La mer").encoded() }
        assertThat(compose("repli", "La mer").displayText).isEqualTo("La mer")
        assertThat(compose("repli", " ").displayText).isNull()
        assertThat(E2eeContent.compose("texte", null, null, "c1", "cid_1", 1).displayText).isEqualTo("texte")
    }

    @Test
    fun anEditRewritesTheCaption_andKeepsTheFallbackOfOlderReaders() {
        val edited = compose("repli", "La mer").rewritten("L'océan")
        assertThat(edited.caption).isEqualTo("L'océan")
        assertThat(edited.text).isEqualTo("repli")
        assertThat(E2eeContent.compose("a", null, null, "c1", "cid_1", 1).rewritten("b").text).isEqualTo("b")
    }

    @Test
    fun aPointerThisDeviceCannotReopen_isNotReadable() {
        assertThat(pointer.isReadable).isTrue()
        assertThat(pointer.copy(scheme = "client-v2").isReadable).isFalse()
        assertThat(pointer.copy(id = "../../users/me").isReadable).isFalse()
        assertThat(pointer.copy(size = -1).isReadable).isFalse()
        assertThat(pointer.copy(size = E2eeAttachmentPointer.MAX_SIZE + 1).isReadable).isFalse()
        val poster = E2eeAttachmentThumbnail("image/jpeg", "AAAA", "64f0c0ffee00000000000a02", "AAAA", 2)
        assertThat(pointer.copy(thumbnail = poster).blobIds).containsExactly("64f0c0ffee00000000000a01", "64f0c0ffee00000000000a02").inOrder()
        assertThat(pointer.copy(thumbnail = poster.copy(id = "x")).isReadable).isFalse()
        assertThat(pointer.toString()).doesNotContain("AAAA")
    }

    private fun repositoryFile(path: String): File = generateSequence(File(".").absoluteFile) { it.parentFile }
        .map { File(it, path) }.firstOrNull { it.isFile } ?: throw AssertionError("Fichier partagé introuvable : $path")
}
