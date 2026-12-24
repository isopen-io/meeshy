package me.meeshy.sdk.e2ee.libsignal

import me.meeshy.core.e2ee.content.E2eeAttachmentPointer
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.content.E2eeSealedPlace
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffects

/**
 * Ce qu'un message chiffré porte avant d'être scellé : un texte, des pièces dont le blob est déjà monté, un lieu.
 * [fallback] est ce qu'un appareil trop ancien pour les pièces affiche à leur place ; il est requis dès qu'il y en a.
 */
internal data class EndToEndDraft(
    val text: String,
    val language: String?,
    val replyToId: String? = null,
    val attachments: List<E2eeAttachmentPointer> = emptyList(),
    val place: E2eeSealedPlace? = null,
    val fallback: String? = null,
    /**
     * Sans aucun appareil chiffré chez le correspondant, un texte TAPÉ dans le fil part dans le tête-à-tête lisible de la paire
     * (#20076). Un contenu transféré vers une conversation chiffrée, jamais : il échoue, sans partir en clair (#26305).
     */
    val mayTurnReadable: Boolean = true,
) {
    private val carriesPieces: Boolean get() = attachments.isNotEmpty() || place != null

    fun sealedIn(conversationId: String, clientMessageId: String, sentAtMillis: Long): E2eeContent {
        val content = E2eeContent.compose(
            if (carriesPieces) fallback else text, language, replyToId, conversationId, clientMessageId, sentAtMillis, attachments,
        )
        return if (carriesPieces) content.copy(caption = text.takeIf { it.isNotBlank() }, location = place) else content
    }

    override fun toString(): String = "EndToEndDraft(pieces=${attachments.size}, place=${place != null})"
}

/** L'envoi d'un contenu chiffré par la file durable : le clair au coffre d'abord, jamais dans Room ni dans la file. */
internal fun interface EndToEndContentSending {
    /** Rend le `cid_` de la bulle ; un [clientMessageId] déjà né retrouve la sienne. */
    suspend fun send(
        conversationId: String,
        peerUserId: String,
        draft: EndToEndDraft,
        sender: MeeshyUser,
        effects: MessageEffects,
        clientMessageId: String?,
    ): String
}
