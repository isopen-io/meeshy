package me.meeshy.core.kernel.kept

import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.sdk.model.KernelLinkMark

/** Ce que la feuille dit des fichiers d'un message gardé. */
public sealed interface KernelKeptShape {
    public data object Text : KernelKeptShape
    public data object Photo : KernelKeptShape
    public data object Video : KernelKeptShape
    public data object Voice : KernelKeptShape
    public data object File : KernelKeptShape
    public data class Several(val count: Int) : KernelKeptShape

    public companion object {
        /** [categories] : une par fichier d'origine ; une piste traduite n'en est pas un. */
        public fun of(categories: List<KernelCategory>): KernelKeptShape = when (categories.size) {
            0 -> Text
            1 -> when (categories.first()) {
                KernelCategory.IMAGE -> Photo
                KernelCategory.VIDEO -> Video
                KernelCategory.AUDIO -> Voice
                KernelCategory.DOCUMENT -> File
            }
            else -> Several(categories.size)
        }
    }
}

/** Ce qu'une garde désigne, et ce que la feuille en montre, en mémoire. */
public sealed interface KernelKeptSubject {
    /** Refaire le geste sur le même objet reprend sa garde. */
    public fun isSameAs(other: KernelKeptSubject): Boolean

    /** Le lien d'une publication ou d'une communauté (#26059). */
    public class Link(public val mark: KernelLinkMark, public val target: KernelKeptLink.Target) : KernelKeptSubject {
        override fun isSameAs(other: KernelKeptSubject): Boolean = other is Link && other.target.isSameAs(target)
    }

    /** Un message entier (#26055). [categories] : les dossiers où ses fichiers iraient seuls. */
    public class Message(
        public val id: String,
        public val author: String,
        public val excerpt: String?,
        public val messageType: String,
        public val categories: List<KernelCategory>,
        public val thumbnail: ByteArray?,
    ) : KernelKeptSubject {
        public val shape: KernelKeptShape get() = KernelKeptShape.of(categories)

        override fun isSameAs(other: KernelKeptSubject): Boolean = other is Message && other.id == id
    }
}

/**
 * Ce qu'un geste « Ajouter au Kernel » a figé (miroir de `KernelKeptParcel` d'iOS) : un lien, sans rien lire, ou un message
 * dont les fichiers sont déjà lus. [recheck] relit le portillon sur l'état LOCAL juste avant la validation.
 */
public class KernelKeptParcel private constructor(
    public val draft: KernelKeptDraft,
    public val subject: KernelKeptSubject,
    public val recheck: suspend () -> KernelKeptRefusal?,
) {
    override fun toString(): String = "KernelKeptParcel"

    public companion object {
        public fun of(mark: KernelLinkMark, account: String, nowEpochMs: Long): KernelKeptParcel? {
            val target = when (mark.subject) {
                KernelLinkMark.Subject.PUBLICATION -> KernelKeptLink.Post(mark.id, mark.type)
                KernelLinkMark.Subject.COMMUNITY -> KernelKeptLink.Community(mark.id)
            }
            val link = KernelKeptLink(target, KernelKeptInstant.of(nowEpochMs))
            val ready = KernelKeptDraft.compose(link, account, nowEpochMs) as? KernelKeptComposition.Ready ?: return null
            return KernelKeptParcel(ready.draft, KernelKeptSubject.Link(mark, target)) { null }
        }

        /** Un message dont le brouillon se compose déjà, avec ses fichiers. */
        public fun of(subject: KernelKeptSubject.Message, draft: KernelKeptDraft, recheck: suspend () -> KernelKeptRefusal?): KernelKeptParcel =
            KernelKeptParcel(draft, subject, recheck)
    }
}
