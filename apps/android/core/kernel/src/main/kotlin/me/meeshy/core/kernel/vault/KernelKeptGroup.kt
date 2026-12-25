package me.meeshy.core.kernel.vault

/**
 * Les messages gardés d'une même conversation (#26081), sous le nom qu'elle portait en dernier. [conversationId] `null` : ce
 * qui n'est pas un message lisible, une version plus récente ou un élément illisible.
 */
public data class KernelKeptGroup(val conversationId: String?, val title: String?, val entries: List<KernelKeptEntry>) {

    public companion object {
        /** La conversation gardée le plus récemment d'abord, l'ordre servi dans chacune, et le reste à la fin. */
        public fun arrange(entries: List<KernelKeptEntry>): List<KernelKeptGroup> {
            val (messages, others) = entries.partition { it.summary is KernelKeptSummary.Message }
            val groups = messages.groupBy { (it.summary as KernelKeptSummary.Message).conversationId }.map { (conversation, kept) ->
                KernelKeptGroup(conversation, kept.firstNotNullOfOrNull { (it.summary as KernelKeptSummary.Message).conversationTitle }, kept)
            }
            return if (others.isEmpty()) groups else groups + KernelKeptGroup(null, null, others)
        }
    }
}
