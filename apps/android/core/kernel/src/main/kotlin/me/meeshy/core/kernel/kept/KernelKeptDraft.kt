package me.meeshy.core.kernel.kept

import java.util.UUID
import kotlinx.coroutines.Job
import kotlinx.coroutines.sync.Mutex
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.KernelItemKey
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.deposit.KernelProvenance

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
 * Un message ou un signet FIGÉ, prêt à être gardé. Son identifiant et sa clé naissent avec lui : un nouvel essai réutilise CETTE
 * instance et renvoie donc exactement le même corps. Rien d'arrivé après n'y entre.
 */
public class KernelKeptDraft private constructor(
    manifestJson: String,
    content: KernelPlainSource,
    /** Le compte qui l'a préparé, le seul pour qui il se garde. */
    internal val account: String,
) {
    public val clientItemId: String = UUID.randomUUID().toString().uppercase()
    internal class Body(val manifestJson: String, val content: KernelPlainSource)

    /** Le clair figé ; `null` une fois le brouillon gardé, refusé, abandonné, ou le Kernel fermé après un échec. */
    internal var body: Body? = Body(manifestJson, content)
        @Synchronized get
        private set

    /** Plus rien à garder : un nouvel essai se compose à neuf. */
    public val isSpent: Boolean get() = body == null

    internal val itemKey: KernelItemKey = KernelItemKey()

    @Volatile
    internal var provenance: KernelProvenance = KernelProvenance.None

    /** Une seule garde à la fois : la suivante attend, et trouve l'issue de la première. */
    internal val turn: Mutex = Mutex()

    private var keeping: Job? = null
    private var isAbandoned = false

    /** Le dépôt que la passerelle tient pour ce brouillon, tant qu'il n'est pas validé. */
    internal var depositId: String? = null
        @Synchronized get
        @Synchronized set

    /** L'élément gardé ; `null` tant que la passerelle n'a pas confirmé. */
    internal var keptId: String? = null
        @Synchronized get
        private set

    /** Confie la garde [job] au brouillon ; `false` si l'on y a déjà renoncé. */
    @Synchronized
    internal fun begin(job: Job): Boolean {
        if (isAbandoned) return false
        keeping = job
        return true
    }

    /** La garde en cours est finie. `true` si l'on y a renoncé : c'est à elle de retirer le dépôt. */
    @Synchronized
    internal fun end(): Boolean {
        keeping = null
        return isAbandoned
    }

    /** Le portillon a refusé : ce brouillon ne sert plus. */
    @Synchronized
    internal fun refuse() {
        isAbandoned = true
        forget()
    }

    /** La passerelle a confirmé. `false` si l'on y a renoncé entre-temps : l'élément est alors à retirer. */
    @Synchronized
    internal fun kept(id: String): Boolean {
        isValidated = true
        if (isAbandoned) return false
        stays(id)
        return true
    }

    /** La validation est partie : sans réponse lue, la passerelle a pu garder l'élément. */
    private var isCommitSent = false

    /** La validation part. `false` si l'on y a renoncé : elle ne doit pas partir. */
    @Synchronized
    internal fun commitSent(): Boolean {
        if (isAbandoned) return false
        isCommitSent = true
        return true
    }

    /** Un retrait est parti sans que la passerelle le refuse : l'élément a pu disparaître, en tout ou en partie. */
    @get:Synchronized
    @set:Synchronized
    internal var isWithdrawalUnsure: Boolean = false

    /** La passerelle n'a plus l'élément : rien n'en est gardé, un nouvel essai dépose à neuf. */
    @Synchronized
    internal fun withdrawn() {
        depositId = null
        isValidated = false
        isCommitSent = false
        isWithdrawalUnsure = false
    }

    /**
     * La validation est partie, ou a été confirmée, sans qu'on sache si l'élément est resté : ni gardé, ni retiré. Se lit
     * sans rien jeter.
     */
    public val mayBeKept: Boolean
        @Synchronized get() = keptId == null && depositId != null && (isCommitSent || isValidated)

    /** Validé puis abandonné : seul un retrait réussi permet de dire que rien n'est gardé. */
    @get:Synchronized
    @set:Synchronized
    internal var isValidated: Boolean = false

    @Synchronized
    internal fun stays(id: String) {
        keptId = id
        depositId = null
        forget()
    }

    private fun forget() {
        body = null
        itemKey.release()
    }

    /**
     * Renonce : la clé et le texte s'effacent, la garde en cours s'arrête et retire son dépôt elle-même. Rend le
     * dépôt que PERSONNE ne retirera, laissé par un essai échoué. Sans effet sur un message déjà gardé.
     */
    @Synchronized
    internal fun abandon(): String? {
        if (keptId != null) return null
        if (isAbandoned) return depositId.takeIf { keeping == null }
        isAbandoned = true
        forget()
        val running = keeping ?: return depositId
        running.cancel()
        return null
    }

    /** Oublie le clair et la clé, garde en cours comprise, sans rien demander à la passerelle : le compte est sorti. */
    public fun discard() {
        abandon()
    }

    override fun toString(): String = "KernelKeptDraft"

    public companion object {
        private const val MAX_PREVIEWS = 4

        /**
         * Fige [message]. [files] porte le contenu de chaque pièce, au même rang que `message.pieces` ; `offset` et `size`
         * se calculent d'après eux. [account] : le compte connecté. Une citation retenue ne garde que son
         * genre. Quatre vignettes au plus ; elles et le visage partent tous avant qu'un texte trop long soit refusé.
         */
        public fun compose(message: KernelKeptMessage, files: List<KernelPlainSource>, account: String, addedAtEpochMillis: Long): KernelKeptComposition {
            if (account.isBlank() || message.pieces.size != files.size || files.any { it.size < 1 }) return KernelKeptComposition.Invalid
            if (files.any { it.size > KernelCrypto.MAX_PLAIN_SIZE }) return KernelKeptComposition.TooLarge
            val plainSize = KernelKept.paddedContentSize(files.sumOf { it.size }) ?: return KernelKeptComposition.TooLarge
            val placed = placed(message, files)
            val json = manifest(KernelKept.KIND_MESSAGE, placed.toJson(), plainSize, addedAtEpochMillis)
                ?: manifest(KernelKept.KIND_MESSAGE, placed.withoutPictures().toJson(), plainSize, addedAtEpochMillis)
                ?: return KernelKeptComposition.TooLarge
            if (KernelKept.read(json, KernelCrypto.partCount(plainSize)) !is KernelKeptReading.Message) return KernelKeptComposition.Invalid
            return KernelKeptComposition.Ready(KernelKeptDraft(json, KernelKeptContent(files.toList(), plainSize), account))
        }

        /** Fige un signet. Son manifeste et son contenu ont la taille de ceux du plus petit message. */
        public fun compose(link: KernelKeptLink, account: String, addedAtEpochMillis: Long): KernelKeptComposition {
            val plainSize = KernelKept.paddedContentSize(0)
            if (account.isBlank() || plainSize == null) return KernelKeptComposition.Invalid
            val json = manifest(link.kind, link.toJson(), plainSize, addedAtEpochMillis) ?: return KernelKeptComposition.TooLarge
            if (KernelKept.read(json, KernelCrypto.partCount(plainSize)) != KernelKeptReading.Link(link)) return KernelKeptComposition.Invalid
            return KernelKeptComposition.Ready(KernelKeptDraft(json, KernelKeptContent(emptyList(), plainSize), account))
        }

        private fun placed(message: KernelKeptMessage, files: List<KernelPlainSource>): KernelKeptMessage {
            val offsets = files.runningFold(0L) { offset, file -> offset + file.size }
            return message.copy(pieces = message.pieces.mapIndexed { i, piece -> piece.copy(offset = offsets[i], size = files[i].size) })
                .withPreviews(MAX_PREVIEWS).withoutWithheldQuote()
        }

        private fun KernelKeptMessage.withoutWithheldQuote(): KernelKeptMessage =
            if (quote?.withheld != true) this else copy(quote = KernelKeptQuote(quote.kind, withheld = true))

        private fun KernelKeptMessage.withoutPictures(): KernelKeptMessage = withPreviews(0).copy(author = author.copy(avatar = null))

        private fun KernelKeptMessage.withPreviews(limit: Int): KernelKeptMessage {
            var left = limit
            return copy(pieces = pieces.map { if (it.preview == null || left-- > 0) it else it.copy(preview = null) })
        }

        /** Le JSON bourré à son palier ; `null` au-delà de la borne. */
        private fun manifest(kind: String, body: JsonObject, plainSize: Long, addedAtEpochMillis: Long): String? {
            val bare = json(kind, body, plainSize, addedAtEpochMillis, pad = "")
            val bytes = bare.encodeToByteArray().size.toLong()
            val padded = KernelKept.paddedManifestSize(bytes) ?: return null
            return json(kind, body, plainSize, addedAtEpochMillis, pad = " ".repeat((padded - bytes).toInt()))
        }

        private fun json(kind: String, body: JsonObject, plainSize: Long, addedAtEpochMillis: Long, pad: String): String = JsonObject(
            mapOf(
                "name" to JsonPrimitive(KernelKept.NAME),
                "mimeType" to JsonPrimitive(KernelKept.MIME_TYPE),
                "plainSize" to JsonPrimitive(plainSize),
                "addedAt" to JsonPrimitive(addedAtEpochMillis / 1000.0 - REFERENCE_DATE_EPOCH_SECONDS),
                "kept" to JsonObject(
                    mapOf("v" to JsonPrimitive(KernelKept.VERSION), "kind" to JsonPrimitive(kind), "body" to body),
                ),
                "pad" to JsonPrimitive(pad),
            ),
        ).toString()

        /** 2001-01-01T00:00:00Z, l'origine des dates de Foundation. */
        private const val REFERENCE_DATE_EPOCH_SECONDS = 978_307_200L
    }
}
