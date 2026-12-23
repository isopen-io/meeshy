package me.meeshy.core.kernel

import com.google.common.truth.Truth.assertThat
import java.util.UUID
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Test

/**
 * Les vecteurs fil à fil que KernelCrypto.swift rejoue aussi (`packages/shared/fixtures/kernel-crypto.vectors.json`,
 * calculés par node:crypto) : un élément scellé sur un iPhone s'ouvre sur Android, et l'inverse.
 */
class KernelCryptoVectorsTest {
    private val vectors: JsonObject = Json.parseToJsonElement(sharedFixture("kernel-crypto.vectors.json")).jsonObject

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content
    private fun obj(key: String): JsonObject = vectors.getValue(key).jsonObject

    @Test
    fun `la KEK de chaque porte est celle des autres clients`() {
        val exportKey = vectors.text("exportKeyHex").hexBytes()
        vectors.getValue("kek").jsonArray.map { it.jsonObject }.forEach { v ->
            assertThat(KernelCrypto.kek(exportKey, v.text("target")).hex()).isEqualTo(v.text("keyHex"))
        }
    }

    @Test
    fun `la cle d'une categorie a code propre est celle des autres clients`() {
        val v = obj("ownCategoryWrappingKey")
        val key = KernelCrypto.ownCategoryWrappingKey(v.text("masterKeyHex").hexBytes(), v.text("categoryExportKeyHex").hexBytes(), v.text("category"))
        assertThat(key.hex()).isEqualTo(v.text("keyHex"))
    }

    @Test
    fun `les cles scellees ailleurs s'ouvrent ici`() {
        val exportKey = vectors.text("exportKeyHex").hexBytes()
        val mk = obj("wrappedMasterKey")
        assertThat(KernelCrypto.unwrapMasterKey(mk.text("sealed"), KernelCrypto.kek(exportKey, mk.text("kekTarget"))).hex()).isEqualTo(mk.text("masterKeyHex"))

        val ck = obj("wrappedCategoryKey")
        assertThat(KernelCrypto.unwrapCategoryKey(ck.text("sealed"), ck.text("wrappingKeyHex").hexBytes(), ck.text("category")).hex()).isEqualTo(ck.text("categoryKeyHex"))

        val dek = obj("wrappedItemKey")
        assertThat(KernelCrypto.unwrapItemKey(dek.text("sealed"), dek.text("categoryKeyHex").hexBytes(), dek.text("clientItemId")).hex()).isEqualTo(dek.text("dekHex"))
    }

    @Test
    fun `un manifeste ecrit par iOS s'ouvre ici avec toutes ses valeurs`() {
        val v = obj("manifest")
        val expected = v.getValue("expected").jsonObject
        val manifest = KernelCrypto.openManifest(v.text("sealed"), v.text("dekHex").hexBytes())

        assertThat(manifest.name).isEqualTo(expected.text("name"))
        assertThat(manifest.mimeType).isEqualTo(expected.text("mimeType"))
        assertThat(manifest.plainSize).isEqualTo(expected.getValue("plainSize").jsonPrimitive.long)
        assertThat(manifest.width).isEqualTo(expected.getValue("width").jsonPrimitive.int)
        assertThat(manifest.height).isEqualTo(expected.getValue("height").jsonPrimitive.int)
        assertThat(manifest.durationMs).isEqualTo(expected.getValue("durationMs").jsonPrimitive.long)
        assertThat(manifest.thumbnail?.hex()).isEqualTo(expected.text("thumbnailHex"))
        assertThat(manifest.addedAtEpochMillis).isEqualTo((expected.getValue("addedAtSecondsSince1970").jsonPrimitive.double * 1000).toLong())
        assertThat(manifest.source).isEqualTo(expected.text("source"))
    }

    @Test
    fun `un manifeste ecrit ici garde la forme que iOS decode`() {
        val manifest = KernelManifest(
            name = "a.jpg", mimeType = "image/jpeg", plainSize = 3, thumbnail = byteArrayOf(1, 2, 3),
            addedAtEpochMillis = 1_765_307_200_500,
        )
        val json = Json.parseToJsonElement(KernelManifest.encodeToJson(manifest)).jsonObject

        assertThat(json.getValue("thumbnail").jsonPrimitive.content).isEqualTo("AQID")
        assertThat(json.getValue("addedAt").jsonPrimitive.double).isEqualTo(1_765_307_200.5 - 978_307_200)
        assertThat(json.keys).doesNotContain("width")
        assertThat(json.keys).doesNotContain("source")
    }

    @Test
    fun `un segment scelle ailleurs s'ouvre ici`() {
        val v = obj("singleSegmentPart")
        val opened = KernelCrypto.openParts(listOf(KernelBase64Url.decode(v.text("sealed"))!!), v.text("dekHex").hexBytes())
        assertThat(opened.hex()).isEqualTo(v.text("plainHex"))
    }

    /** La passerelle refuse toute autre forme (`isSealedKey`, `isClientItemId`, `kernel-kept-store.ts`). */
    @Test
    fun `chaque cle scellee ici a la forme que la passerelle exige`() {
        val sealedKey = Regex("[A-Za-z0-9_-]{80}")
        repeat(200) {
            val key = KernelCrypto.randomKey()
            val wrapping = KernelCrypto.randomKey()
            val own = KernelCrypto.ownCategoryWrappingKey(wrapping, ByteArray(64), "IMAGE")
            val clientItemId = UUID.randomUUID().toString().uppercase()
            assertThat(clientItemId).matches("[A-Za-z0-9_-]{1,128}")
            listOf(
                KernelCrypto.wrapMasterKey(key, wrapping),
                KernelCrypto.wrapCategoryKey(key, wrapping, "IMAGE"),
                KernelCrypto.wrapCategoryKey(key, own, "IMAGE"),
                KernelCrypto.wrapItemKey(key, wrapping, clientItemId),
            ).forEach { assertThat(it).matches(sealedKey.pattern) }
        }
    }
}
