package me.meeshy.sdk.media

import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.outbox.SendFailureClassifier
import me.meeshy.sdk.outbox.SendResult

/**
 * **Le serveur ne prend pas ce fichier** (#26580) : il a répondu non à une pièce du Kernel, et répondrait non à chaque essai.
 * Elle échoue au premier, avec la raison que sa bulle dit : le fichier est trop lourd ([TOO_LARGE]), ou il n'est pas accepté
 * ([REASON]). Rien n'est gardé : la bulle propose de la retirer, jamais de la renvoyer.
 */
public object MediaRefusal {
    public const val REASON: String = "media-refused"
    public const val TOO_LARGE: String = "media-too-large"
    private const val PAYLOAD_TOO_LARGE = 413

    public fun isReason(reason: String?): Boolean = reason == REASON || reason == TOO_LARGE

    /** La raison d'un refus décidé ; `null` quand [error] dit autre chose, qu'un nouvel essai peut réparer. */
    public fun of(error: ApiError?): String? = when {
        error == null || SendFailureClassifier.classify(error) !is SendResult.PermanentFailure -> null
        error.httpStatus == PAYLOAD_TOO_LARGE -> TOO_LARGE
        else -> REASON
    }
}

/** Les échecs d'un média que rejouer répéterait à l'identique : son lieu ne se retire pas, ses octets sont perdus, le serveur le refuse. */
internal object MediaDeadEnd {
    fun isReason(reason: String?): Boolean =
        MediaLocationRefusal.isReason(reason) || MediaLoss.isReason(reason) || MediaRefusal.isReason(reason)
}
