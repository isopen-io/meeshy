package me.meeshy.core.kernel.opaque

/**
 * Le client OPAQUE (RFC 9807) de My Kernel, miroir de `KernelOpaqueClient` (MeeshySDK). Le code ne quitte jamais
 * l'appareil : seuls des messages du protocole partent. Messages et clés en base64url sans bourrage.
 */
public interface KernelOpaqueClient {
    public suspend fun startRegistration(code: String): KernelOpaqueStarted

    public suspend fun finishRegistration(code: String, state: String, response: String): KernelOpaqueRegistered

    public suspend fun startLogin(code: String): KernelOpaqueStarted

    /** `null` quand le code est FAUX : le client le sait sans rien envoyer de plus. */
    public suspend fun finishLogin(code: String, state: String, response: String): KernelOpaqueLoggedIn?
}

public data class KernelOpaqueStarted(val state: String, val request: String) {
    override fun toString(): String = "KernelOpaqueStarted(…)"
}

public data class KernelOpaqueRegistered(val record: String, val exportKey: String) {
    override fun toString(): String = "KernelOpaqueRegistered(…)"
}

public data class KernelOpaqueLoggedIn(val finishRequest: String, val exportKey: String) {
    override fun toString(): String = "KernelOpaqueLoggedIn(…)"
}

/** Le client natif n'a pas pu servir : bibliothèque absente de ce build, ou message refusé par le protocole. */
public class KernelOpaqueFailure(public val reason: Reason) : Exception("kernel opaque: ${reason.name.lowercase()}") {
    public enum class Reason { UNAVAILABLE, ENCODING, PROTOCOL }
}
