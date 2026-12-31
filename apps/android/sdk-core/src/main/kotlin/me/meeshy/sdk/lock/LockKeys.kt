package me.meeshy.sdk.lock

/**
 * Les clés d'un espace de codes : les mêmes pour chaque compte, et pour les codes communs à l'appareil d'avant #20764.
 * Les échecs d'un code se comptent à côté de lui, hors des deux préfixes qui listent les chats.
 */
internal object LockKeys {
    const val MASTER_PIN = "master_pin"
    const val PROTECTED_CODE = "protected_code"
    const val LOCK_PREFIX = "lock_"
    const val KERNEL_PREFIX = "kernel_"
    private const val ATTEMPTS_PREFIX = "attempts_"

    /** La valeur d'un rangement : seule la présence de sa clé compte. */
    const val KEPT = "1"

    fun lock(conversationId: String): String = LOCK_PREFIX + conversationId

    fun kernel(conversationId: String): String = KERNEL_PREFIX + conversationId

    fun attempts(key: String): String = ATTEMPTS_PREFIX + key

    /** Un code posé, par opposition à un compte d'échecs ou à un rangement. */
    fun isCode(key: String): Boolean = key == MASTER_PIN || key == PROTECTED_CODE || key.startsWith(LOCK_PREFIX)

    fun isKernel(key: String): Boolean = key.startsWith(KERNEL_PREFIX)
}
