package me.meeshy.core.kernel.kept

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import me.meeshy.sdk.model.KernelLinkMark

/**
 * Le lien qu'un geste « Ajouter au Kernel » a figé (#26059, miroir de `KernelKeptParcel` d'iOS), et [mark], ce que la feuille
 * en montre, en mémoire. Se fige sans rien lire : ni réseau, ni fichier.
 */
public class KernelKeptParcel private constructor(public val draft: KernelKeptDraft, public val mark: KernelLinkMark, public val target: KernelKeptLink.Target) {

    override fun toString(): String = "KernelKeptParcel"

    public companion object {
        private val INSTANT = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).withZone(ZoneOffset.UTC)

        public fun of(mark: KernelLinkMark, account: String, nowEpochMs: Long): KernelKeptParcel? {
            val target = when (mark.subject) {
                KernelLinkMark.Subject.PUBLICATION -> KernelKeptLink.Post(mark.id, mark.type)
                KernelLinkMark.Subject.COMMUNITY -> KernelKeptLink.Community(mark.id)
            }
            val link = KernelKeptLink(target, INSTANT.format(Instant.ofEpochMilli(nowEpochMs)))
            val ready = KernelKeptDraft.compose(link, account, nowEpochMs) as? KernelKeptComposition.Ready ?: return null
            return KernelKeptParcel(ready.draft, mark, target)
        }
    }
}
