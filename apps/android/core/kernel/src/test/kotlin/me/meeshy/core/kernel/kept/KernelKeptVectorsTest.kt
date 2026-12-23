package me.meeshy.core.kernel.kept

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.security.MessageDigest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.hex
import me.meeshy.core.kernel.hexBytes
import me.meeshy.core.kernel.sharedFixture
import org.junit.Assert.assertThrows
import org.junit.Test

/** Rejoue `packages/shared/fixtures/kernel-kept.vectors.json`, que TypeScript, Swift et Kotlin lisent tous. */
class KernelKeptVectorsTest {
    private val vectors = Json.parseToJsonElement(sharedFixture("kernel-kept.vectors.json")).jsonObject

    private fun rows(name: String) = vectors.getValue(name).jsonArray.map { it.jsonObject }
    private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.content
    private fun JsonObject.long(key: String) = getValue(key).jsonPrimitive.long

    /** Deux JSON disent la même chose : les nombres se comparent en valeur (`3` et `3.0`). */
    private fun same(a: JsonElement, b: JsonElement): Boolean = when (a) {
        is JsonObject -> b is JsonObject && a.keys == b.keys && a.all { (k, v) -> same(v, b.getValue(k)) }
        is JsonArray -> b is JsonArray && a.size == b.size && a.zip(b).all { (x, y) -> same(x, y) }
        is JsonNull -> b is JsonNull
        is JsonPrimitive -> b is JsonPrimitive && a.isString == b.isString &&
            (a.content == b.content || (!a.isString && a.doubleOrNull != null && a.doubleOrNull == b.doubleOrNull))
    }

    @Test
    fun `chaque lecture partagee rend la meme issue et le meme corps`() {
        val read = rows("read")
        assertThat(read.size).isAtLeast(56)
        read.forEach { vector ->
            val label = vector.text("label")
            val reading = KernelKept.read(vector.text("json"), vector.getValue("partCount").jsonPrimitive.int)
            val state = when (reading) {
                is KernelKeptReading.Message -> "ok"
                is KernelKeptReading.Link -> "link"
                KernelKeptReading.Newer -> "newer"
                KernelKeptReading.Unreadable -> "unreadable"
            }
            assertWithMessage(label).that(state).isEqualTo(vector.text("expected"))
            if (reading is KernelKeptReading.Message) {
                val expected = vector.getValue("body")
                assertWithMessage("$label\n${reading.message.toJson()}\n$expected").that(same(reading.message.toJson(), expected)).isTrue()
            }
        }
    }

    @Test
    fun `les bornes et les paliers sont ceux du contrat`() {
        val limits = vectors.getValue("limits").jsonObject
        assertThat(KernelKept.MAX_MANIFEST_JSON_BYTES.toLong()).isEqualTo(limits.long("maxManifestJsonBytes"))
        assertThat(KernelCrypto.MAX_PLAIN_SIZE).isEqualTo(limits.long("maxPlainSize"))
        assertThat(KernelCrypto.SEGMENT_SIZE.toLong() * KernelCrypto.SEGMENTS_PER_PART).isEqualTo(limits.long("plainPartBytes"))
        rows("paddedContent").forEach {
            assertWithMessage(it.toString()).that(KernelKept.paddedContentSize(it.long("contentBytes"))).isEqualTo(it.getValue("plainSize").jsonPrimitive.longOrNull)
        }
        rows("paddedManifest").forEach {
            assertWithMessage(it.toString()).that(KernelKept.paddedManifestSize(it.long("jsonBytes"))).isEqualTo(it.getValue("paddedBytes").jsonPrimitive.longOrNull)
        }
        rows("partCounts").forEach { assertThat(KernelCrypto.partCount(it.long("plainSize"))).isEqualTo(it.getValue("partCount").jsonPrimitive.int) }
    }

    @Test
    fun `ce qu'un autre client a scelle s'ouvre ici`() {
        val sealed = vectors.getValue("sealed").jsonObject
        val dek = sealed.text("dekHex").hexBytes()
        val folderKey = KernelCrypto.unwrapCategoryKey(sealed.getValue("wrappedFolderKey").jsonObject.text("sealed"), sealed.text("masterKeyHex").hexBytes(), KernelKept.FOLDER)
        assertThat(folderKey.hex()).isEqualTo(sealed.text("folderKeyHex"))
        assertThat(KernelCrypto.unwrapItemKey(sealed.getValue("wrappedItemKey").jsonObject.text("sealed"), folderKey, sealed.text("clientItemId")).hex()).isEqualTo(sealed.text("dekHex"))

        val manifest = sealed.getValue("manifest").jsonObject
        val json = KernelCrypto.openManifestJson(manifest.text("sealed"), dek)
        assertThat(json.encodeToByteArray().size).isEqualTo(manifest.getValue("jsonBytes").jsonPrimitive.int)
        assertThat(KernelKept.read(json, 1)).isInstanceOf(KernelKeptReading.Message::class.java)

        val content = sealed.getValue("content").jsonObject
        val part = KernelBase64Url.decode(content.text("sealed"))!!
        assertThat(KernelCrypto.openPart(part, 0, content.long("plainSize"), dek)).isEqualTo(ByteArray(content.long("plainSize").toInt()))
        val altered = part.copyOf().also { it[content.getValue("alteredByteIndex").jsonPrimitive.int] = (it[content.getValue("alteredByteIndex").jsonPrimitive.int].toInt() xor 1).toByte() }
        assertThrows(KernelCryptoException::class.java) { KernelCrypto.openPart(altered, 0, content.long("plainSize"), dek) }
    }

    @Test
    fun `les pieces se suivent bout a bout puis des zeros, lues par n'importe quelle fenetre`() {
        val composition = vectors.getValue("composition").jsonObject
        val pieces = composition.getValue("piecesHex").jsonArray.map { it.jsonPrimitive.content.hexBytes() }
        val plainSize = composition.long("plainSize")
        val source = KernelKeptContent(pieces.map(KernelPlainSource::of), plainSize)

        assertThat(source.size).isEqualTo(plainSize)
        listOf(plainSize.toInt(), 7, 4_096).forEach { window ->
            val digest = MessageDigest.getInstance("SHA-256")
            var offset = 0L
            while (offset < plainSize) {
                val length = minOf(window.toLong(), plainSize - offset).toInt()
                digest.update(source.read(offset, length))
                offset += length
            }
            assertThat(digest.digest().hex()).isEqualTo(composition.text("sha256Hex"))
        }
    }
}
