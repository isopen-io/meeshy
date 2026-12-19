package me.meeshy.sdk.model.piece

import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.EndToEndRegime
import me.meeshy.sdk.model.MessageExitOffer
import me.meeshy.sdk.model.exitOffer

/**
 * **Cette pièce a-t-elle une adresse EN CLAIR que ce téléphone sait lire ?** (#24445, relecture de la PR #24615) — la
 * question que pose « Ajouter au Kernel » avant de s'offrir : au menu d'un message, dans l'aperçu d'une pièce et dans les
 * pleins écrans. Une même pièce reçoit une seule réponse, où qu'on la regarde.
 *
 * Échec fermé : non dès que la conversation ou le message est de bout en bout (scellé comme ouvert), ou que le message ou
 * l'une de ses pièces se dit chiffré ([MessageExitOffer.isEncrypted]), y compris en régime `server` ou `hybrid`, que ce
 * téléphone ne sépare pas encore d'un blob opaque. Le cas chiffré s'ouvrira ici, et nulle part ailleurs (#24618).
 * La protection propre à la pièce (vue unique, flou, scellé) reste la loi de [MessagePieceTarget] et de la bulle.
 */
object PieceClearAddress {

    fun isReadable(exits: MessageExitOffer, messageIsEndToEnd: Boolean, conversationIsEndToEnd: Boolean): Boolean =
        !conversationIsEndToEnd && !messageIsEndToEnd && !exits.isEncrypted

    fun isReadable(message: ApiMessage, conversationIsEndToEnd: Boolean): Boolean = isReadable(
        exits = message.exitOffer(conversationIsEncrypted = conversationIsEndToEnd),
        messageIsEndToEnd = EndToEndRegime.isEndToEnd(message.encryptionMode) || PieceSealing.messageIsSealed(message),
        conversationIsEndToEnd = conversationIsEndToEnd,
    )
}
