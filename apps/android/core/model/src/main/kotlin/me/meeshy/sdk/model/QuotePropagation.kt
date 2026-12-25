package me.meeshy.sdk.model

/**
 * Les citations suivent leur message — miroir de `followQuotes` (iOS, `MessagePersistenceActor+EditDelete`).
 *
 * Une réponse grave l'aperçu de son parent dans `replyTo`. Quand le parent est modifié, le texte
 * cité devient le nouveau texte ; quand il est supprimé, la citation est SCELLÉE (plus rien de lui
 * ne se lit dans les réponses) ; quand il arrive au bout de sa durée de vie, elle s'en va. Fonctions pures :
 * l'écriture en base est l'affaire de l'appelant.
 */
object QuotePropagation {

    /** Cette réponse cite-t-elle l'un des identifiants du parent (id serveur OU local) ? */
    fun quotes(reply: ApiMessage, parentIds: Collection<String>): Boolean {
        val quoted = reply.replyTo?.id ?: reply.replyToId ?: return false
        return quoted in parentIds
    }

    /**
     * Le texte du parent est-il un secret que la citation ne doit pas reprendre ? Chiffré, vue
     * unique, flouté, ou déjà purgé en « vue unique ouverte » — même lecture que la passerelle.
     */
    fun holdsProtectedContent(parent: ApiMessage): Boolean =
        parent.isEncrypted == true || parent.isViewOnce == true || parent.isBlurred == true ||
            ((parent.effectFlags?.toLong() ?: 0L) and AttachmentProtection.MASKING_FLAGS) != 0L

    /**
     * La réponse [reply] après la modification de son parent ([parentIds]) en [newContent]. Rendue
     * telle quelle (même instance) quand elle ne cite pas le parent, quand le parent est protégé
     * ([parentProtected]), quand la citation est scellée (supprimée) ou protégée, ou quand le texte
     * cité est déjà le bon. Ce texte est l'ORIGINAL : ses traductions de citation sont retirées,
     * elles ne disent plus le nouveau texte.
     */
    fun followEdit(
        reply: ApiMessage,
        parentIds: Collection<String>,
        newContent: String,
        parentProtected: Boolean,
    ): ApiMessage {
        val quote = reply.replyTo ?: return reply
        if (parentProtected || !quotes(reply, parentIds)) return reply
        if (isSealed(quote) || quote.isProtected) return reply
        if (quote.content == newContent) return reply
        return reply.copy(replyTo = quote.copy(content = newContent, translations = null))
    }

    /**
     * La réponse [reply] après la suppression de son parent : la citation est scellée — texte,
     * traductions et pièces effacés, `deletedAt` posé. Déjà scellée ⇒ rendue telle quelle.
     */
    fun sealDeleted(reply: ApiMessage, parentIds: Collection<String>, deletedAtIso: String): ApiMessage {
        val quote = reply.replyTo ?: return reply
        if (!quotes(reply, parentIds) || isSealed(quote)) return reply
        return reply.copy(
            replyTo = quote.copy(
                content = "",
                translations = null,
                attachments = null,
                attachmentReplyTo = null,
                deletedAt = deletedAtIso,
            ),
        )
    }

    /**
     * La réponse [reply] quand son parent est arrivé au bout de sa durée de vie (#26334) : elle reste, sa citation s'en va,
     * déjà scellée ou non. Elle garde l'identifiant de ce qu'elle citait, comme la passerelle le sert.
     */
    fun withoutQuote(reply: ApiMessage, parentIds: Collection<String>): ApiMessage {
        val quote = reply.replyTo ?: return reply
        if (!quotes(reply, parentIds)) return reply
        return reply.copy(replyTo = null, replyToId = reply.replyToId ?: quote.id)
    }

    /**
     * [page], telle que la liste d'un fil la sert : elle montre toujours ce que ses messages citent, donc un cité qu'elle nomme
     * sans le montrer n'a plus rien à montrer ([ApiMessage.quoteWithdrawn]). Ni la recherche ni une trame ne le promettent.
     */
    fun asThreadServes(page: List<ApiMessage>): List<ApiMessage> =
        page.map { if (it.replyToId != null && it.replyTo == null) it.copy(quoteWithdrawn = true) else it }

    /** Une citation scellée : son message a été supprimé, ou la passerelle le sert parti à son échéance ([hasLeft]). */
    fun isSealed(quote: ApiMessageReplyPreview): Boolean = quote.deletedAt != null

    /**
     * La passerelle sert ainsi la citation d'un éphémère échu : retiré à l'instant même de son échéance (#8562). Rien n'en
     * reste à l'écran, à la différence d'un message supprimé, qui se dit tel. Cet appareil n'écrit jamais cette forme.
     */
    fun hasLeft(quote: ApiMessageReplyPreview): Boolean {
        val removed = isoToEpochMillisOrNull(quote.deletedAt) ?: return false
        return removed == isoToEpochMillisOrNull(quote.expiresAt)
    }
}
