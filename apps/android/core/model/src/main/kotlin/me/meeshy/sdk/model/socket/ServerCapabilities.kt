package me.meeshy.sdk.model.socket

import me.meeshy.sdk.model.ApiMessage

/** Ce que la passerelle qui vient d'admettre la socket tient pour l'appareil (`SERVER_CAPABILITIES`, `authenticated`). */
public object ServerCapabilities {
    /** Un message livré par CETTE socket est déjà marqué remis : l'appareil n'a pas d'accusé à envoyer (#26650). */
    public const val AUTO_DELIVERY: String = "auto-delivery"
}

/**
 * L'appareil doit-il l'accusé de RÉCEPTION d'un message que la socket vient de livrer ?
 *
 * Une passerelle antérieure n'annonce pas [ServerCapabilities.AUTO_DELIVERY] : l'accusé part alors comme avant. Un avis
 * système arrive sans remise automatique : le sien reste toujours à l'appareil.
 */
public object DeliveryReceiptLaw {
    public fun isOwed(message: ApiMessage, currentUserId: String?, capabilities: Set<String>): Boolean {
        if (currentUserId == null) return false
        if ((message.sender?.resolvedUserId ?: message.senderId) == currentUserId) return false
        val isNotice = message.messageType == NOTICE_TYPE || message.isSystemMessage
        return isNotice || ServerCapabilities.AUTO_DELIVERY !in capabilities
    }

    private const val NOTICE_TYPE = "system"
}
