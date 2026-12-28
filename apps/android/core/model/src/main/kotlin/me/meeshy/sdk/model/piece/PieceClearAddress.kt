package me.meeshy.sdk.model.piece

import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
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
 * téléphone ne sépare pas encore d'un blob opaque. Seule exception (#24618) : une pièce que CET appareil a déjà ouverte
 * ([isOpenedHere]) se lit à son adresse locale, plage par plage, sans clair sur le disque ni pièce entière en mémoire.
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

    /**
     * La pièce est-elle ouverte sur cet appareil, et rien d'elle ni de son message ne la retient ? L'ouverture se lit sur
     * [ApiMessageAttachment.openedOnDevice], que seul le rendu de bout en bout pose : le serveur ne peut pas la déclarer.
     */
    fun isOpenedHere(piece: ApiMessageAttachment, message: ApiMessage): Boolean =
        piece.openedOnDevice && !PieceSealing.isSealed(piece) && (piece.effectFlags ?: 0L) == 0L &&
            !PieceSealing.messageIsSealed(message) && isOpenedHere(message.exitOffer())

    /** La même question pour la SEULE pièce d'une bulle, qui ne tient que l'offre de son message. */
    fun isOpenedHere(exits: MessageExitOffer): Boolean = exits.holdsOpenedPiece && exits.mayBeKept
}
