package me.meeshy.sdk.media

import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.outbox.SendFailureClassifier
import me.meeshy.sdk.outbox.SendResult

/**
 * **Le serveur n'a pas pris une pièce du Kernel alors que le téléphone est connecté** (#26580) : elle a eu ses quelques
 * essais, puis elle échoue avec cette raison, que son message et sa bulle portent. Sans réseau, c'est [MediaOnlineOnly].
 * Elle n'est pas définitive : les octets restent scellés le temps du processus, et « Réessayer » repart avec eux.
 */
public object MediaServerUnavailable {
    public const val REASON: String = "media-server-unavailable"

    public fun isReason(reason: String?): Boolean = reason == REASON

    /**
     * [error] dit-il que le serveur n'a pas répondu, ou pas pu ? Un refus décidé n'en est pas un, ni une copie que
     * l'appareil n'a pas su préparer ([OutgoingMediaSanitizer.UNREADABLE_CODE]).
     */
    public fun isSaidBy(error: ApiError?): Boolean {
        if (error == null || error.code == OutgoingMediaSanitizer.UNREADABLE_CODE) return false
        return when (SendFailureClassifier.classify(error)) {
            SendResult.TransientFailure, SendResult.TransportFailure -> true
            else -> false
        }
    }
}

/**
 * Les échecs d'une pièce du Kernel dont les octets attendent « Réessayer », scellés, le temps du processus : sans réseau, sans
 * réponse du serveur, ou pour toute autre cause qu'un nouvel essai peut réparer ([REASON] : la session a expiré, le téléphone
 * n'a plus de place…), que la bulle ne détaille pas.
 */
internal object KernelPieceRetry {
    const val REASON: String = "kernel-piece-retry"

    fun keepsBytes(reason: String?): Boolean =
        reason == REASON || MediaOnlineOnly.isReason(reason) || MediaServerUnavailable.isReason(reason)
}
