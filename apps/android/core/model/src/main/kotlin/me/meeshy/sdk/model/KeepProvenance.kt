package me.meeshy.sdk.model

/**
 * De qui vient ce qu'on garde, et de quand (#24654, miroir de `KernelProvenance` d'iOS). L'hôte qui montre le média le
 * DÉCLARE, rien ne se devine : sans date servie, il n'y a pas de provenance ; sans auteur connu, la date seule se dit.
 */
data class KeepProvenance(val author: String?, val atMillis: Long) {
    companion object {
        fun of(author: String?, servedAt: String?): KeepProvenance? =
            isoToEpochMillisOrNull(servedAt)?.let { KeepProvenance(author?.takeIf(String::isNotBlank), it) }
    }
}
