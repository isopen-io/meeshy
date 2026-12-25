package me.meeshy.app.chat

import me.meeshy.sdk.model.ConversationClearance

/**
 * Un GIF ou un sticker de fournisseur part par sa référence, EN CLAIR (#22993) : la puce ne s'offre et l'envoi ne s'accepte
 * que si la conversation est CONNUE claire. Un mode inconnu ferme, comme `serverMayKeepStickers` d'iOS.
 */
internal object StickerReferenceAdmission {
    fun admits(clearance: ConversationClearance, threadShowsEndToEnd: Boolean): Boolean =
        clearance == ConversationClearance.CLEAR && !threadShowsEndToEnd
}
