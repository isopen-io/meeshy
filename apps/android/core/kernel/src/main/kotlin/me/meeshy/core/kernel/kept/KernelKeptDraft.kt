package me.meeshy.core.kernel.kept

import java.util.UUID
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.KernelPlainSource

/** Les pièces bout à bout, puis des zéros jusqu'à [size], lues par fenêtres : aucun clair n'est assemblé sur le disque. */
internal class KernelKeptContent(private val files: List<KernelPlainSource>, override val size: Long) : KernelPlainSource {

    override fun read(offset: Long, length: Int): ByteArray {
        val window = ByteArray(length)
        val end = offset + length
        var start = 0L
        for (file in files) {
            val from = maxOf(offset, start)
            val until = minOf(end, start + file.size)
            if (from < until) {
                val bytes = file.read(from - start, (until - from).toInt())
                if (bytes.size.toLong() != until - from) throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
                bytes.copyInto(window, (from - offset).toInt())
                bytes.fill(0)
            }
            start += file.size
            if (start >= end) break
        }
        return window
    }
}

/** L'issue d'une composition. Rien n'est encore parti. */
public sealed interface KernelKeptComposition {
    public data class Ready(val draft: KernelKeptDraft) : KernelKeptComposition

    /** Plus d'1 Mio de texte, ou plus de 3,5 Gio de fichiers : la garde se refuse, rien ne se tronque. */
    public data object TooLarge : KernelKeptComposition

    /** Ce que l'app a donné ne se relirait pas. */
    public data object Invalid : KernelKeptComposition
}

/**
 * Un message FIGÉ, prêt à être gardé. Son identifiant et sa clé naissent avec lui : un nouvel essai réutilise CETTE
 * instance et renvoie donc exactement le même corps. Rien d'arrivé après n'y entre.
 */
public class KernelKeptDraft private constructor(internal val manifestJson: String, internal val content: KernelPlainSource) {
    public val clientItemId: String = UUID.randomUUID().toString().uppercase()
    internal val itemKey: ByteArray = KernelCrypto.randomKey()

    /** La clé quitte la mémoire une fois l'élément validé, ou la garde abandonnée. Cette instance ne sert plus ensuite. */
    internal fun release() {
        itemKey.fill(0)
    }

    internal val isReleased: Boolean get() = itemKey.all { it == 0.toByte() }

    override fun toString(): String = "KernelKeptDraft"

    public companion object {
        private const val MAX_PREVIEWS = 4

        /**
         * Fige [message]. [files] porte le contenu de chaque pièce, au même rang que `message.pieces` ; `offset` et `size`
         * se calculent d'après eux. Quatre vignettes au plus ; elles partent toutes avant qu'un texte trop long soit refusé.
         */
        public fun compose(message: KernelKeptMessage, files: List<KernelPlainSource>, addedAtEpochMillis: Long): KernelKeptComposition {
            if (message.pieces.size != files.size || files.any { it.size < 1 }) return KernelKeptComposition.Invalid
            if (files.any { it.size > KernelCrypto.MAX_PLAIN_SIZE }) return KernelKeptComposition.TooLarge
            val plainSize = KernelKept.paddedContentSize(files.sumOf { it.size }) ?: return KernelKeptComposition.TooLarge
            val placed = placed(message, files)
            val json = manifest(placed, plainSize, addedAtEpochMillis)
                ?: manifest(placed.withPreviews(0), plainSize, addedAtEpochMillis)
                ?: return KernelKeptComposition.TooLarge
            if (KernelKept.read(json, KernelCrypto.partCount(plainSize)) !is KernelKeptReading.Message) return KernelKeptComposition.Invalid
            return KernelKeptComposition.Ready(KernelKeptDraft(json, KernelKeptContent(files.toList(), plainSize)))
        }

        private fun placed(message: KernelKeptMessage, files: List<KernelPlainSource>): KernelKeptMessage {
            val offsets = files.runningFold(0L) { offset, file -> offset + file.size }
            return message.copy(pieces = message.pieces.mapIndexed { i, piece -> piece.copy(offset = offsets[i], size = files[i].size) })
                .withPreviews(MAX_PREVIEWS)
        }

        private fun KernelKeptMessage.withPreviews(limit: Int): KernelKeptMessage {
            var left = limit
            return copy(pieces = pieces.map { if (it.preview == null || left-- > 0) it else it.copy(preview = null) })
        }

        /** Le JSON bourré à son palier ; `null` au-delà de la borne. */
        private fun manifest(message: KernelKeptMessage, plainSize: Long, addedAtEpochMillis: Long): String? {
            val bare = json(message, plainSize, addedAtEpochMillis, pad = "")
            val bytes = bare.encodeToByteArray().size.toLong()
            val padded = KernelKept.paddedManifestSize(bytes) ?: return null
            return json(message, plainSize, addedAtEpochMillis, pad = " ".repeat((padded - bytes).toInt()))
        }

        private fun json(message: KernelKeptMessage, plainSize: Long, addedAtEpochMillis: Long, pad: String): String = JsonObject(
            mapOf(
                "name" to JsonPrimitive(KernelKept.NAME),
                "mimeType" to JsonPrimitive(KernelKept.MIME_TYPE),
                "plainSize" to JsonPrimitive(plainSize),
                "addedAt" to JsonPrimitive(addedAtEpochMillis / 1000.0 - REFERENCE_DATE_EPOCH_SECONDS),
                "kept" to JsonObject(
                    mapOf("v" to JsonPrimitive(KernelKept.VERSION), "kind" to JsonPrimitive(KernelKept.KIND_MESSAGE), "body" to message.toJson()),
                ),
                "pad" to JsonPrimitive(pad),
            ),
        ).toString()

        /** 2001-01-01T00:00:00Z, l'origine des dates de Foundation. */
        private const val REFERENCE_DATE_EPOCH_SECONDS = 978_307_200L
    }
}
