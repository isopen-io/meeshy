package me.meeshy.core.kernel

import com.google.common.truth.Truth.assertThat
import java.security.MessageDigest
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertThrows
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
    fun `la copie d'une cle de dossier s'ouvre avec la cle maitresse seule, pour ce dossier et cette epoque`() {
        val v = obj("recoveryKey")
        val mk = v.text("masterKeyHex").hexBytes()
        val folder = v.text("folder")
        val epoch = v.getValue("epoch").jsonPrimitive.int
        assertThat(KernelCrypto.recoveryWrappingKey(mk, folder).hex()).isEqualTo(v.text("wrappingKeyHex"))
        assertThat(KernelCrypto.openRecoveryKey(v.text("sealed"), mk, folder, epoch).hex()).isEqualTo(v.text("categoryKeyHex"))

        val mine = KernelCrypto.sealRecoveryKey(v.text("categoryKeyHex").hexBytes(), mk, folder, epoch)
        assertThat(mine).hasLength(80)
        assertThat(KernelCrypto.openRecoveryKey(mine, mk, folder, epoch).hex()).isEqualTo(v.text("categoryKeyHex"))

        val refused = listOf(
            { KernelCrypto.openRecoveryKey(v.text("sealed"), mk, "IMAGE", epoch) },
            { KernelCrypto.openRecoveryKey(v.text("sealed"), mk, folder, epoch + 1) },
            { KernelCrypto.openRecoveryKey(v.text("sealed"), KernelCrypto.randomKey(), folder, epoch) },
            { KernelCrypto.unwrapCategoryKey(v.text("sealed"), mk, folder) },
        )
        refused.forEach { open -> assertThrows(KernelCryptoException::class.java) { open() } }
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

    @Test
    fun `un contenu vide scelle ailleurs s'ouvre ici, et prive de son segment il est refuse`() {
        val v = obj("emptyPart")
        val sealed = KernelBase64Url.decode(v.text("sealed"))!!
        val dek = v.text("dekHex").hexBytes()

        assertThat(KernelCrypto.openParts(listOf(sealed), dek)).isEmpty()
        assertThat(KernelCrypto.openPart(sealed, 0, 0, dek)).isEmpty()
        assertThrows(KernelCryptoException::class.java) { KernelCrypto.openParts(listOf(ByteArray(0)), dek) }
        assertThrows(KernelCryptoException::class.java) { KernelCrypto.openPart(ByteArray(0), 0, 0, dek) }
    }

    /** #23871 : ce que le fichier dit d'un contenu de plusieurs segments, recomposé avec ses nonces. */
    private class Content(val plain: ByteArray, val segments: List<ByteArray>, val parts: List<Pair<Int, String>>, val plainSha256: String) {
        fun sealedParts(segments: List<ByteArray> = this.segments): List<ByteArray> =
            segments.chunked(KernelCrypto.SEGMENTS_PER_PART).map { part -> part.reduce { all, next -> all + next } }
    }

    private val multiSegmentDek = obj("multiSegmentParts").text("dekHex").hexBytes()

    private fun sha256(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).hex()

    private fun contents(): List<Content> {
        val v = obj("multiSegmentParts")
        val period = v.getValue("plainPeriod").jsonPrimitive.int
        return v.getValue("contents").jsonArray.map { it.jsonObject }.map { content ->
            val plain = ByteArray(content.getValue("plainSize").jsonPrimitive.int) { (it % period).toByte() }
            val nonces = content.getValue("nonceHex").jsonArray.map { it.jsonPrimitive.content.hexBytes() }
            val segments = nonces.mapIndexed { index, nonce ->
                val start = index * KernelCrypto.SEGMENT_SIZE
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(multiSegmentDek, "AES"), GCMParameterSpec(128, nonce))
                cipher.updateAAD("seg:$index:${if (index == nonces.lastIndex) 1 else 0}:v1".encodeToByteArray())
                nonce + cipher.doFinal(plain, start, minOf(KernelCrypto.SEGMENT_SIZE, plain.size - start))
            }
            val parts = content.getValue("parts").jsonArray.map { it.jsonObject }
                .map { it.getValue("sealedSize").jsonPrimitive.int to it.text("sealedSha256Hex") }
            Content(plain, segments, parts, content.text("plainSha256Hex"))
        }
    }

    @Test
    fun `un contenu de plusieurs segments scelle ailleurs s'ouvre ici, entier et part par part`() {
        contents().forEach { content ->
            val parts = content.sealedParts()
            assertThat(parts.map { it.size to sha256(it) }).isEqualTo(content.parts)
            assertThat(KernelCrypto.partCount(content.plain.size.toLong())).isEqualTo(content.parts.size)

            assertThat(sha256(KernelCrypto.openParts(parts, multiSegmentDek))).isEqualTo(content.plainSha256)
            val opened = parts.mapIndexed { rank, part -> KernelCrypto.openPart(part, rank, content.plain.size.toLong(), multiSegmentDek) }
            assertThat(sha256(opened.reduce { all, next -> all + next })).isEqualTo(content.plainSha256)
        }
    }

    @Test
    fun `un segment tronque, retire ou permute n'ouvre rien`() {
        contents().forEach { content ->
            val (first, second) = content.segments
            val rest = content.segments.drop(2)
            val altered = listOf(
                content.segments.dropLast(1) + listOf(content.segments.last().let { it.copyOf(it.size - 1) }),
                content.segments.dropLast(1),
                listOf(second, first) + rest,
            )
            val size = content.plain.size.toLong()
            altered.map { content.sealedParts(it) }.forEach { parts ->
                assertThrows(KernelCryptoException::class.java) { KernelCrypto.openParts(parts, multiSegmentDek) }
                assertThrows(KernelCryptoException::class.java) {
                    content.parts.indices.forEach { KernelCrypto.openPart(parts.getOrElse(it) { ByteArray(0) }, it, size, multiSegmentDek) }
                }
            }
        }
    }

    /** Sans reste, tous les segments ont la même taille : seul leur rang refuse celui qui manque ou change de place. */
    @Test
    fun `un multiple exact prive de son dernier segment, ou permute, est refuse par le rang des segments`() {
        val full = contents().filter { it.plain.size % KernelCrypto.SEGMENT_SIZE == 0 }
        assertThat(full).isNotEmpty()
        full.forEach { content ->
            val segments = content.segments
            val altered = listOf(
                segments.dropLast(1),
                listOf(segments[1], segments[0]) + segments.drop(2),
                segments.dropLast(2) + segments.takeLast(2).reversed(),
            )
            altered.forEach { chunks ->
                val size = chunks.size.toLong() * KernelCrypto.SEGMENT_SIZE
                val parts = content.sealedParts(chunks)
                val whole = assertThrows(KernelCryptoException::class.java) { KernelCrypto.openParts(parts, multiSegmentDek) }
                assertThat(whole.failure).isEqualTo(KernelCryptoException.Failure.AUTHENTICATION)
                val byPart = assertThrows(KernelCryptoException::class.java) {
                    parts.forEachIndexed { rank, part -> KernelCrypto.openPart(part, rank, size, multiSegmentDek) }
                }
                assertThat(byPart.failure).isEqualTo(KernelCryptoException.Failure.AUTHENTICATION)
            }
        }
    }

    /** Deux premières parts pleines de même taille, l'une seule, l'autre suivie d'une part : aucune ne s'ouvre à la place de l'autre. */
    @Test
    fun `une part pleine ne s'ouvre que pour la suite avec laquelle elle a ete scellee`() {
        val partSize = KernelCrypto.SEGMENTS_PER_PART * KernelCrypto.SEALED_SEGMENT_SIZE
        val full = contents().filter { it.parts.first().first == partSize }
        assertThat(full.map { it.parts.size }).containsExactly(2, 1).inOrder()
        full.zip(full.reversed()).forEach { (content, other) ->
            val error = assertThrows(KernelCryptoException::class.java) {
                KernelCrypto.openPart(content.sealedParts().first(), 0, other.plain.size.toLong(), multiSegmentDek)
            }
            assertThat(error.failure).isEqualTo(KernelCryptoException.Failure.AUTHENTICATION)
        }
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
