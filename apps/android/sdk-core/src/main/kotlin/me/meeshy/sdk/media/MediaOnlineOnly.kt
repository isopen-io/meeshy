package me.meeshy.sdk.media

/**
 * **Une pièce du Kernel ne part qu'avec du réseau** (#26549, comme sur iPhone) : coupée pendant l'envoi, elle ne reste pas en
 * file, sa ligne et son message échouent tout de suite. C'est la raison qu'ils portent, et ce que la bulle dit. Elle n'est
 * PAS définitive : les octets restent scellés le temps du processus, et « Réessayer » repart avec eux ([HeldUploadGuard]).
 */
public object MediaOnlineOnly {
    public const val REASON: String = "media-online-only"

    public fun isReason(reason: String?): Boolean = reason == REASON
}
