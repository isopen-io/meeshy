package me.meeshy.core.kernel.kept

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.hex
import me.meeshy.core.kernel.hexBytes
import me.meeshy.core.kernel.sharedFixture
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
        val draft = (KernelKeptDraft.compose(message, files.map(KernelPlainSource::of), System.currentTimeMillis()) as KernelKeptComposition.Ready).draft
        val count = KernelCrypto.partCount(draft.content.size)
        return Sealed(
            masterKeyHex = masterKey.hex(),
            wrappedFolderKey = KernelCrypto.wrapCategoryKey(folderKey, masterKey, KernelKept.FOLDER),
            clientItemId = draft.clientItemId,
            wrappedDek = KernelCrypto.wrapItemKey(checkNotNull(draft.itemKey.copy()), folderKey, draft.clientItemId),
            encryptedManifest = KernelCrypto.sealManifestJson(draft.manifestJson, checkNotNull(draft.itemKey.copy())),
            partCount = count,
            parts = (0 until count).map { KernelBase64Url.encode(KernelCrypto.sealPart(draft.content, it, checkNotNull(draft.itemKey.copy()))) },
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
        listOf("swift", "kotlin").forEach { assertOpens(Json.decodeFromString(Sealed.serializer(), sharedFixture("kernel-kept-sealed/$it.json")), it) }
    }

    @Test
    fun `ce que ce module scelle maintenant, il l'ouvre`() = assertOpens(seal(), "kotlin")
}
