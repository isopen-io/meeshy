package me.meeshy.sdk.model.sync

import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.MessageEditOrdering

/**
 * CE QU'UN `message:edited` FAIT DE LA LIGNE QU'IL NOMME (#26335, #26334).
 *
 * Le texte de quelqu'un se date par `editedAt`. Une ligne du SYSTÈME — appel, trace, durée, fond, arrivées regroupées — est
 * complétée sur place par la passerelle : personne ne l'a modifiée, elle ne porte jamais « modifié », et sa révision se date
 * par `updatedAt`, le seul instant qu'une lecture resservira.
 */
object ServedEdit {

    private const val SYSTEM_TYPE = "system"

    /** Une ligne que la passerelle réécrit elle-même, sans que personne l'ait modifiée. */
    fun isCompletedInPlace(message: ApiMessage): Boolean =
        message.isSystemMessage || message.messageType == SYSTEM_TYPE || message.callSummary != null

    /** L'instant de la révision que porte [message] ; `null` quand il n'en dit rien. */
    fun revisionIso(message: ApiMessage): String? =
        if (isCompletedInPlace(message)) message.updatedAt else message.editedAt

    /** [message] sans la mention « modifié » quand personne ne l'a modifié. */
    fun normalized(message: ApiMessage): ApiMessage =
        if (isCompletedInPlace(message) && (message.isEdited || message.editedAt != null)) {
            message.copy(isEdited = false, editedAt = null)
        } else {
            message
        }

    /** Une livraison retardée ou en double ne fait pas régresser une révision plus récente. */
    fun accepts(stored: ApiMessage, incoming: ApiMessage): Boolean =
        MessageEditOrdering.acceptsIso(revisionIso(stored), revisionIso(incoming))

    /** [incoming] est-elle une NOUVELLE écriture de la ligne [stored] par la passerelle, et non la même livrée deux fois ? */
    fun isRewritten(stored: ApiMessage, incoming: ApiMessage): Boolean =
        isCompletedInPlace(incoming) && incoming.updatedAt != stored.updatedAt

    /**
     * La ligne [stored] après [incoming], ou [stored] elle-même quand la trame est périmée. Une ligne que la passerelle
     * réécrit repart avec la durée et l'échéance servies, `null` compris, et garde sa place.
     */
    fun applied(stored: ApiMessage, incoming: ApiMessage): ApiMessage {
        if (!accepts(stored, incoming)) return stored
        val next = normalized(incoming).keepingQuoteOf(stored)
        val timed = if (isRewritten(stored, incoming)) next else next.keepingDeadlinesOf(stored)
        return if (isCompletedInPlace(incoming)) timed.copy(createdAt = stored.createdAt ?: timed.createdAt) else timed
    }

    /** Une trame muette sur la citation la laisse à la ligne ; seule celle qui la retire l'enlève ([ApiMessage.quoteWithdrawn]). */
    private fun ApiMessage.keepingQuoteOf(stored: ApiMessage): ApiMessage = copy(
        replyToId = replyToId ?: stored.replyToId,
        replyTo = replyTo ?: stored.replyTo.takeUnless { quoteWithdrawn },
        quoteWithdrawn = false,
    )

    /** L'édition d'un membre tait les échéances du message : ce qu'elle tait reste, sans quoi il ne partirait plus à son heure. */
    private fun ApiMessage.keepingDeadlinesOf(stored: ApiMessage): ApiMessage = copy(
        expiresAt = expiresAt ?: stored.expiresAt,
        ephemeralDuration = ephemeralDuration ?: stored.ephemeralDuration,
        lifetimeSeconds = lifetimeSeconds ?: stored.lifetimeSeconds,
        lifetimeEndsAt = lifetimeEndsAt ?: stored.lifetimeEndsAt,
    )
}
