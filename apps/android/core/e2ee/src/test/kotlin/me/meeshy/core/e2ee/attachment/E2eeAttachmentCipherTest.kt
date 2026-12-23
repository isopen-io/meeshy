package me.meeshy.core.e2ee.attachment

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertThrows
import org.junit.Test

/** #13047 — le chiffreur Android rejoue les vecteurs communs écrits par OpenSSL, et refuse tout blob altéré avant un octet de clair. */
class E2eeAttachmentCipherTest {

    private class Vector(json: JsonObject) {
        private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.content
        val name = json.text("name")
        val key = hex(json.text("key"))
        val iv = hex(json.text("iv"))
        val plaintext = hex(json.text("plaintext"))
        val size = json.getValue("size").jsonPrimitive.long
        val paddedSize = json.getValue("paddedSize").jsonPrimitive.long
        val blob = hex(json.text("blob"))
        val digest = hex(json.text("digest"))
        val secret = E2eeAttachmentSecret(key, digest, size)
    }

    private val vectors: List<Vector> =
        Json.parseToJsonElement(repositoryFile("packages/shared/fixtures/e2ee-attachment/client-v1.vectors.json").readText())
            .jsonObject.getValue("vectors").jsonArray.map { Vector(it.jsonObject) }

    private fun refusalOf(blob: ByteArray, secret: E2eeAttachmentSecret): E2eeAttachmentRefusal =
        assertThrows(E2eeAttachmentException::class.java) { E2eeAttachmentCipher.open(blob, secret) }.refusal

    private fun resealed(blob: ByteArray, secret: E2eeAttachmentSecret, size: Long = secret.size) =
        E2eeAttachmentSecret(secret.key, MessageDigest.getInstance("SHA-256").digest(blob), size)

    @Test
    fun everyVector_sealsToTheSharedBlob_andOpensBack() {
        assertThat(vectors).hasSize(5)
        vectors.forEach { vector ->
            val blob = ByteArrayOutputStream()
            val secret = E2eeAttachmentCipher.seal(ByteArrayInputStream(vector.plaintext), blob, vector.key, vector.iv)

            assertWithMessage(vector.name).that(blob.toByteArray()).isEqualTo(vector.blob)
            assertWithMessage(vector.name).that(secret).isEqualTo(vector.secret)
            assertWithMessage(vector.name).that(E2eeAttachmentCipher.paddedSize(vector.size)).isEqualTo(vector.paddedSize)
            assertWithMessage(vector.name).that(E2eeAttachmentCipher.blobSize(vector.size)).isEqualTo(vector.blob.size.toLong())
            assertWithMessage(vector.name).that(E2eeAttachmentCipher.open(vector.blob, vector.secret)).isEqualTo(vector.plaintext)
        }
    }

    @Test
    fun aFileIsReadAtAnyPosition_withoutEverBeingDecryptedToDisk() {
        val vector = vectors.first { it.name == "beyond-64-kib" }
        val directory = File(System.getProperty("java.io.tmpdir"), "e2ee-reader-${System.nanoTime()}").apply { mkdirs() }
        try {
            val file = File(directory, "blob").apply { writeBytes(vector.blob) }
            E2eeAttachmentCipher.reader(file, vector.secret).use { reader ->
                assertThat(reader.size).isEqualTo(vector.size)
                listOf(0L to 1, 5L to 40, 16L to 16, 65_530L to 100, 1L to 70_000, 69_999L to 10).forEach { (at, count) ->
                    val into = ByteArray(count + 3)
                    val read = reader.read(at, into, 3, count)
                    val expected = vector.plaintext.copyOfRange(at.toInt(), minOf(at.toInt() + count, vector.plaintext.size))
                    assertWithMessage("$at+$count").that(into.copyOfRange(3, 3 + read)).isEqualTo(expected)
                }
                assertThat(reader.read(70_000, ByteArray(4))).isEqualTo(0)
                assertThat(reader.read(90_000, ByteArray(4))).isEqualTo(0)
            }
            assertThat(directory.list()).asList().containsExactly("blob")
        } finally {
            directory.deleteRecursively()
        }
    }

    @Test
    fun anAlteredOrTruncatedBlob_isRefusedOnItsDigest() {
        val vector = vectors.first { it.name == "bucket-1234" }
        listOf(0, 20, vector.blob.size - 1).forEach { at ->
            val altered = vector.blob.copyOf().also { it[at] = (it[at].toInt() xor 1).toByte() }
            assertThat(refusalOf(altered, vector.secret)).isEqualTo(E2eeAttachmentRefusal.DIGEST_MISMATCH)
        }
        assertThat(refusalOf(vector.blob.copyOf(vector.blob.size - 16), vector.secret)).isEqualTo(E2eeAttachmentRefusal.DIGEST_MISMATCH)
        assertThat(refusalOf(ByteArray(0), vector.secret)).isEqualTo(E2eeAttachmentRefusal.DIGEST_MISMATCH)
    }

    @Test
    fun aForgedBlobWithAMatchingDigest_isRefusedOnItsMacOrItsShape() {
        val vector = vectors.first { it.name == "bucket-1234" }
        val forged = vector.blob.copyOf().also { it[40] = (it[40].toInt() xor 1).toByte() }
        assertThat(refusalOf(forged, resealed(forged, vector.secret))).isEqualTo(E2eeAttachmentRefusal.MAC_MISMATCH)
        val tag = vector.blob.copyOf().also { it[it.size - 1] = (it[it.size - 1].toInt() xor 1).toByte() }
        assertThat(refusalOf(tag, resealed(tag, vector.secret))).isEqualTo(E2eeAttachmentRefusal.MAC_MISMATCH)
        val shifted = vector.blob.copyOf(vector.blob.size - 3)
        assertThat(refusalOf(shifted, resealed(shifted, vector.secret))).isEqualTo(E2eeAttachmentRefusal.MALFORMED)
        val empty = ByteArray(0)
        assertThat(refusalOf(empty, resealed(empty, vector.secret))).isEqualTo(E2eeAttachmentRefusal.MALFORMED)
    }

    @Test
    fun aSizeBeyondTheClear_andASecretOfTheWrongShape_areRefused() {
        val vector = vectors.first { it.name == "short-text" }
        assertThat(E2eeAttachmentCipher.open(vector.blob, resealed(vector.blob, vector.secret, 541)).size).isEqualTo(541)
        assertThat(refusalOf(vector.blob, resealed(vector.blob, vector.secret, 542))).isEqualTo(E2eeAttachmentRefusal.SIZE_MISMATCH)
        assertThat(refusalOf(vector.blob, resealed(vector.blob, vector.secret, -1))).isEqualTo(E2eeAttachmentRefusal.MALFORMED)
        assertThat(refusalOf(vector.blob, E2eeAttachmentSecret(ByteArray(32), vector.digest, 6))).isEqualTo(E2eeAttachmentRefusal.MALFORMED)
        assertThat(refusalOf(vector.blob, E2eeAttachmentSecret(vector.key, ByteArray(31), 6))).isEqualTo(E2eeAttachmentRefusal.MALFORMED)
    }

    @Test
    fun eachSealing_drawsAFreshKeyAndIv_andNeverPrintsThem() {
        val clear = "Meeshy".toByteArray()
        val first = E2eeAttachmentCipher.seal(clear)
        val second = E2eeAttachmentCipher.seal(clear)

        assertThat(first.secret.key).isNotEqualTo(second.secret.key)
        assertThat(first.blob.copyOf(16)).isNotEqualTo(second.blob.copyOf(16))
        assertThat(E2eeAttachmentCipher.open(first.blob, first.secret)).isEqualTo(clear)
        val empty = E2eeAttachmentCipher.seal(ByteArray(0))
        assertThat(E2eeAttachmentCipher.open(empty.blob, empty.secret)).isEqualTo(ByteArray(0))
        assertThat(first.secret.toString()).isEqualTo("E2eeAttachmentSecret(size=6)")
    }

    private companion object {
        fun hex(text: String): ByteArray = ByteArray(text.length / 2) { text.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

        fun repositoryFile(path: String): File = generateSequence(File(".").absoluteFile) { it.parentFile }
            .map { File(it, path) }.firstOrNull { it.isFile } ?: throw AssertionError("Fichier partagé introuvable : $path")
    }
}
