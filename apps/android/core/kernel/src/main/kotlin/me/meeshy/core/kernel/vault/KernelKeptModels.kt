package me.meeshy.core.kernel.vault

import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.service.KernelKeptRow
import me.meeshy.core.kernel.service.KernelSessionGrant

/** Une ligne du dossier : jamais le corps entier, qui se relit à l'ouverture. Aucune ligne n'est écartée en silence. */
public data class KernelKeptEntry(val id: String, val createdAtEpochMs: Long?, val summary: KernelKeptSummary, internal val clientItemId: String, val isDeposit: Boolean = false) {
    /** Gardé sans code, et pas ouvert par la clé d'ajout qu'on tenait en le lisant. */
    internal val isUnreadableDeposit: Boolean get() = isDeposit && summary == KernelKeptSummary.Unreadable
}

public sealed interface KernelKeptSummary {
    public data class Message(
        val author: String,
        val sentAtEpochMs: Long?,
        val messageType: String,
        /** Le début du texte, dans la langue du lecteur ; `null` pour un message sans texte. */
        val excerpt: String?,
        val pieceCount: Int,
        /** D'où il vient, et le nom que la conversation portait quand on l'a gardé. */
        val conversationId: String,
        val conversationTitle: String?,
    ) : KernelKeptSummary {
        override fun toString(): String = "Message(messageType=$messageType)"
    }

    /** Un signet : son contenu se lit en direct, jamais ici. */
    public data class Link(val link: KernelKeptLink) : KernelKeptSummary

    /** « Élément d'une version plus récente, mets Meeshy à jour ». */
    public data object Newer : KernelKeptSummary

    /** « Élément illisible ». */
    public data object Unreadable : KernelKeptSummary
}

/** Les lignes lues jusqu'ici. [isComplete] : tout le dossier est lu. [problem] : la dernière page n'est pas venue. */
public data class KernelKeptState(
    val entries: List<KernelKeptEntry> = emptyList(),
    val isLoading: Boolean = false,
    val isComplete: Boolean = false,
    val problem: KernelProblem? = null,
    /** Cet appareil a pu juger les ajouts sans code : ce qui ne s'ouvre pas ici ne s'ouvrira nulle part. */
    val judgesDeposits: Boolean = false,
    /** Les lignes tenues par un genre à part (#26896) : aucune clé à venir ne les ouvrirait, donc elles se suppriment toujours. */
    internal val held: Set<String> = emptySet(),
) {
    /** Une ligne gardée sans code ne se supprime comme illisible que d'un appareil qui a pu la juger. */
    public fun canDelete(entry: KernelKeptEntry): Boolean = !entry.isUnreadableDeposit || judgesDeposits || entry.id in held
}

public sealed interface KernelKeepOutcome {
    public data class Kept(val id: String) : KernelKeepOutcome

    /** Un signet désigne déjà cette publication ou cette communauté : rien n'est parti (#26059). */
    public data object AlreadyKept : KernelKeepOutcome

    /** Le portillon a refusé ; le message n'est pas gardé. Un dépôt non validé peut rester scellé sur la passerelle (#21490). */
    public data class Refused(val refusal: KernelKeptRefusal) : KernelKeepOutcome

    /** On a renoncé ([KernelKeptShelf.abandon]) : rien n'est gardé. Un dépôt non validé peut rester scellé sur la passerelle (#21490). */
    public data object Abandoned : KernelKeepOutcome

    /**
     * On a renoncé, mais la validation était partie : la passerelle n'a ni répondu ni retiré l'élément. On ne sait pas si le
     * message est gardé ; la liste relue le dit. [KernelKeptShelf.abandon] réessaie le retrait.
     */
    public data object Unconfirmed : KernelKeepOutcome

    /** La passerelle refuse de le garder sans code ([KernelKeptDepositor]) : le même brouillon se garde Kernel ouvert. */
    public data object CodeNeeded : KernelKeepOutcome

    /** Le même brouillon peut repartir ; il n'a pas été validé, ou sa validation n'a pas été confirmée. Kernel fermé entre-temps : il se recompose. */
    public data class Failed(val problem: KernelProblem) : KernelKeepOutcome
}

public sealed interface KernelKeptOpening {
    public data class Opened(val content: KernelKeptContents) : KernelKeptOpening
    public data class Link(val link: KernelKeptLink) : KernelKeptOpening
    public data object Newer : KernelKeptOpening
    public data object Unreadable : KernelKeptOpening
    public data class Failed(val problem: KernelProblem) : KernelKeptOpening
}

/** Un message ouvert : son corps, et de quoi lire ses pièces par [KernelKeptShelf.read]. */
public class KernelKeptContents internal constructor(
    public val message: KernelKeptMessage,
    internal val row: KernelKeptRow,
    internal val plainSize: Long,
    /** Le dossier dont la clé l'ouvre. */
    internal val folder: String,
) {
    public val id: String get() = row.id

    override fun toString(): String = "KernelKeptContents"
}

/** Les parts qui portent une pièce, et rien d'autre : une photo d'un long message ne se télécharge pas avec sa vidéo. */
internal data class KernelKeptSpan(val parts: IntRange, val start: Long, val end: Long) {
    /** Les octets de la pièce dans la part [part] en clair, de [size] octets. */
    fun within(part: Int, size: Int): IntRange {
        val base = part * PART_BYTES
        return (maxOf(start, base) - base).toInt() until (minOf(end, base + size) - base).toInt()
    }

    companion object {
        const val PART_BYTES = KernelCrypto.SEGMENTS_PER_PART.toLong() * KernelCrypto.SEGMENT_SIZE

        fun of(piece: KernelKeptPiece): KernelKeptSpan {
            val end = piece.offset + piece.size
            return KernelKeptSpan((piece.offset / PART_BYTES).toInt()..((end - 1) / PART_BYTES).toInt(), piece.offset, end)
        }
    }
}

/** La passerelle rend le curseur qu'on vient de lui donner : la suite de la liste ne se lira pas. */
internal class KernelKeptCursorRepeated : IllegalStateException()

internal object KernelKeptKeys {
    /** La clé du dossier que l'accord enveloppe. Illisible, elle ne ferme pas le reste du coffre. */
    fun opened(grant: KernelSessionGrant, masterKey: ByteArray): ByteArray? =
        grant.folders?.firstOrNull { it.folder == KernelKept.FOLDER }?.wrappedKey?.let { wrapped ->
            runCatching { KernelCrypto.unwrapCategoryKey(wrapped, masterKey, KernelKept.FOLDER) }.getOrNull()
        }
}
