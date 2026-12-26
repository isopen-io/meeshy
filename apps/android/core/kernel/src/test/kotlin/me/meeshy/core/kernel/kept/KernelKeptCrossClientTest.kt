package me.meeshy.core.kernel.kept

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.hex
import me.meeshy.core.kernel.hexBytes
import me.meeshy.core.kernel.sharedFixture
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * Un message scellé par CHAQUE client s'ouvre sur tous : `packages/shared/fixtures/kernel-kept-sealed/<client>.json`.
 * `KERNEL_KEPT_SEALED_OUT=<dossier>` fait écrire à ce test ce que ce module scelle lui-même.
 */
class KernelKeptCrossClientTest {

    @Serializable
    private data class Sealed(
        val masterKeyHex: String, val wrappedFolderKey: String, val clientItemId: String, val wrappedDek: String,
        val encryptedManifest: String, val partCount: Int, val parts: List<String>, val text: String, val pieces: List<String>,
    )

    private val text = "Rendez-vous à 8 h / « demain » 👋🏽 — العربية"
    private val preview = KernelKeptImage.of(byteArrayOf(0xfb.toByte(), 0xff.toByte(), 0xfe.toByte()))

    private fun seal(): Sealed {
        val masterKey = KernelCrypto.randomKey()
        val folderKey = KernelCrypto.randomKey()
        val files = listOf(ByteArray(1_000) { (it * 7).toByte() }, "voix".encodeToByteArray())
        val message = keptMessage(text, listOf(keptPiece("été/photo.jpg").copy(preview = preview), keptPiece("voix.m4a")))
        val draft = (KernelKeptDraft.compose(message, files.map(KernelPlainSource::of), "me", System.currentTimeMillis()) as KernelKeptComposition.Ready).draft
        val count = KernelCrypto.partCount(draft.body!!.content.size)
        return Sealed(
            masterKeyHex = masterKey.hex(),
            wrappedFolderKey = KernelCrypto.wrapCategoryKey(folderKey, masterKey, KernelKept.FOLDER),
            clientItemId = draft.clientItemId,
            wrappedDek = KernelCrypto.wrapItemKey(checkNotNull(draft.itemKey.copy()), folderKey, draft.clientItemId),
            encryptedManifest = KernelCrypto.sealManifestJson(draft.body!!.manifestJson, checkNotNull(draft.itemKey.copy())),
            partCount = count,
            parts = (0 until count).map { KernelBase64Url.encode(KernelCrypto.sealPart(draft.body!!.content, it, checkNotNull(draft.itemKey.copy()))) },
            text = text,
            pieces = files.map(KernelBase64Url::encode),
        )
    }

    private fun assertOpens(sealed: Sealed, client: String) {
        val folderKey = KernelCrypto.unwrapCategoryKey(sealed.wrappedFolderKey, sealed.masterKeyHex.hexBytes(), KernelKept.FOLDER)
        val dek = KernelCrypto.unwrapItemKey(sealed.wrappedDek, folderKey, sealed.clientItemId)
        val reading = KernelKept.read(KernelCrypto.openManifestJson(sealed.encryptedManifest, dek), sealed.partCount) as KernelKeptReading.Message
        val plain = sealed.parts.mapIndexed { rank, part -> KernelCrypto.openPart(KernelBase64Url.decode(part)!!, rank, reading.plainSize, dek) }
            .reduce(ByteArray::plus)
        val message = reading.message
        assertWithMessage(client).that(message.text?.content).isEqualTo(sealed.text)
        assertWithMessage(client).that(message.pieces.map { KernelBase64Url.encode(plain.copyOfRange(it.offset.toInt(), (it.offset + it.size).toInt())) })
            .isEqualTo(sealed.pieces)
        assertThat(message.pieces.first().name).isEqualTo("été/photo.jpg")
        assertThat(message.pieces.first().preview).isEqualTo(preview)
    }

    @Test
    fun `ce que chaque client a scelle s'ouvre ici`() {
        System.getenv("KERNEL_KEPT_SEALED_OUT")?.let { File(it, "kotlin.json").writeText(Json { prettyPrint = true }.encodeToString(Sealed.serializer(), seal())) }
        listOf("swift", "kotlin", "web", "swift-4kib", "kotlin-4kib").forEach { assertOpens(Json.decodeFromString(Sealed.serializer(), sharedFixture("kernel-kept-sealed/$it.json")), it) }
    }

    /**
     * Un contenu de DEUX parts pèse plus de 7 Mio : le fixture n'en garde que ce que son auteur a choisi, l'aléa et l'étiquette
     * de chaque segment, et l'empreinte de chaque part. Le clair suit une règle connue ; le chiffré se recompose donc à
     * l'octet près, et l'étiquette de l'auteur s'ouvre, ou non, sous le rang et la marque de fin que CE client calcule.
     */
    @Serializable
    private data class TwoParts(
        val masterKeyHex: String, val wrappedFolderKey: String, val clientItemId: String, val wrappedDek: String,
        val encryptedManifest: String, val partCount: Int, val pieceSizes: List<Int>, val segments: List<List<String>>, val partHashes: List<String>,
    )

    private val pieceSizes = listOf(PART - 3, 10, 5)

    private fun piece(rank: Int, size: Int) = ByteArray(size) { (it * 31 + it / 251 + rank).toByte() }

    private fun sha256(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).hex()

    private fun segments(size: Int) = 0 until size step KernelCrypto.SEALED_SEGMENT_SIZE

    private fun sealTwoParts(): TwoParts {
        val masterKey = KernelCrypto.randomKey()
        val folderKey = KernelCrypto.randomKey()
        val files = pieceSizes.mapIndexed(::piece)
        val message = keptMessage(text, pieceSizes.indices.map { keptPiece("$it.bin") })
        val draft = (KernelKeptDraft.compose(message, files.map(KernelPlainSource::of), "me", System.currentTimeMillis()) as KernelKeptComposition.Ready).draft
        val dek = checkNotNull(draft.itemKey.copy())
        val content = draft.body!!.content
        val parts = (0 until KernelCrypto.partCount(content.size)).map { KernelCrypto.sealPart(content, it, dek) }
        return TwoParts(
            masterKeyHex = masterKey.hex(),
            wrappedFolderKey = KernelCrypto.wrapCategoryKey(folderKey, masterKey, KernelKept.FOLDER),
            clientItemId = draft.clientItemId,
            wrappedDek = KernelCrypto.wrapItemKey(dek, folderKey, draft.clientItemId),
            encryptedManifest = KernelCrypto.sealManifestJson(draft.body!!.manifestJson, dek),
            partCount = parts.size,
            pieceSizes = pieceSizes,
            segments = parts.map { part ->
                segments(part.size).map { from ->
                    val end = minOf(from + KernelCrypto.SEALED_SEGMENT_SIZE, part.size)
                    (part.copyOfRange(from, from + 12) + part.copyOfRange(end - 16, end)).hex()
                }
            },
            partHashes = parts.map(::sha256),
        )
    }

    /** Le chiffré du segment, à l'octet près : même clé, même aléa, même clair. L'étiquette reste celle de l'auteur. */
    private fun recompose(plain: ByteArray, seal: ByteArray, dek: ByteArray): ByteArray {
        val nonce = seal.copyOf(12)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, SecretKeySpec(dek, "AES"), GCMParameterSpec(128, nonce)) }
        return nonce + cipher.doFinal(plain).copyOf(plain.size) + seal.copyOfRange(12, 28)
    }

    private fun assertTwoPartsOpen(sealed: TwoParts, client: String) {
        val folderKey = KernelCrypto.unwrapCategoryKey(sealed.wrappedFolderKey, sealed.masterKeyHex.hexBytes(), KernelKept.FOLDER)
        val dek = KernelCrypto.unwrapItemKey(sealed.wrappedDek, folderKey, sealed.clientItemId)
        val reading = KernelKept.read(KernelCrypto.openManifestJson(sealed.encryptedManifest, dek), sealed.partCount) as KernelKeptReading.Message
        assertWithMessage(client).that(sealed.partCount).isEqualTo(2)
        assertWithMessage(client).that(reading.message.pieces.map { it.size.toInt() }).isEqualTo(sealed.pieceSizes)

        val plain = sealed.pieceSizes.mapIndexed(::piece).reduce(ByteArray::plus).copyOf(reading.plainSize.toInt())
        val parts = sealed.segments.mapIndexed { part, seals ->
            seals.mapIndexed { rank, seal ->
                val from = part * PART + rank * KernelCrypto.SEGMENT_SIZE
                recompose(plain.copyOfRange(from, minOf(from + KernelCrypto.SEGMENT_SIZE, plain.size)), seal.hexBytes(), dek)
            }.reduce(ByteArray::plus)
        }
        assertWithMessage(client).that(parts.map(::sha256)).isEqualTo(sealed.partHashes)
        assertThat(parts.mapIndexed { rank, part -> KernelCrypto.openPart(part, rank, reading.plainSize, dek) }.reduce(ByteArray::plus).contentEquals(plain)).isTrue()

        val rest = plain.size - PART
        assertThrows(KernelCryptoException::class.java) { KernelCrypto.openPart(parts[1], 0, rest.toLong(), dek) }
        assertThrows(KernelCryptoException::class.java) { KernelCrypto.openPart(parts[0], 0, PART.toLong(), dek) }
        assertThrows(KernelCryptoException::class.java) { KernelCrypto.openPart(parts[0], 1, 2L * PART, dek) }
    }

    @Test
    fun `deux parts scellees par chaque client s'ouvrent ici, dans leur ordre et jusqu'a leur fin`() {
        System.getenv("KERNEL_KEPT_SEALED_OUT")?.let { File(it, "kotlin-two-parts.json").writeText(Json { prettyPrint = true }.encodeToString(TwoParts.serializer(), sealTwoParts())) }
        listOf("swift", "kotlin", "web").forEach { assertTwoPartsOpen(Json.decodeFromString(TwoParts.serializer(), sharedFixture("kernel-kept-sealed/$it-two-parts.json")), it) }
    }

    private companion object {
        const val PART = KernelCrypto.SEGMENTS_PER_PART * KernelCrypto.SEGMENT_SIZE
    }

    @Test
    fun `ce que ce module scelle maintenant, il l'ouvre`() = assertOpens(seal(), "kotlin")
}
