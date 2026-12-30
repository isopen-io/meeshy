package me.meeshy.sdk.model.lock

import java.security.MessageDigest
import java.security.SecureRandom
import java.text.Normalizer
import java.util.Base64
import java.util.Locale
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * Le code qui fait paraître « Chats protégés » (#26798, #26785, miroir iOS) : un mot ou des chiffres au choix, tapés dans la
 * recherche des chats. Il cache l'entrée, il n'ouvre aucun chat : chacun garde son propre code.
 */
public object ProtectedChatsCode {
    /** Plus court, une recherche ordinaire le taperait par hasard. */
    public const val MINIMUM_LENGTH: Int = 4

    /** Ce que le clavier ajoute de lui-même (majuscule, espace de fin) ne fait pas un autre code. */
    public fun normalized(text: String): String =
        Normalizer.normalize(text.trim { it.isWhitespace() }, Normalizer.Form.NFKC).lowercase(Locale.ROOT)

    public fun isLongEnough(text: String): Boolean = normalized(text).let { it.codePointCount(0, it.length) } >= MINIMUM_LENGTH

    /** Ce que le coffre en garde. `null` : trop court. */
    public fun credentialFor(text: String): ProtectedChatsCredential? =
        if (isLongEnough(text)) ProtectedChatsCredential.derive(normalized(text)) else null

    public fun matches(text: String, credential: ProtectedChatsCredential): Boolean =
        isLongEnough(text) && credential.matches(normalized(text))
}

/** Un code gardé dérivé et salé, jamais en clair ; illisible, il compte comme posé et ne reconnaît aucun texte. */
public class ProtectedChatsCredential private constructor(
    private val salt: ByteArray,
    private val derived: ByteArray,
    private val iterations: Int,
) {
    public val encoded: String
        get() = listOf(VERSION, iterations.toString(), encoder.encodeToString(salt), encoder.encodeToString(derived))
            .joinToString(SEPARATOR)

    internal fun matches(normalized: String): Boolean =
        MessageDigest.isEqual(derived, derivation(normalized, salt, iterations))

    override fun toString(): String = "ProtectedChatsCredential"

    public companion object {
        private const val VERSION = "v1"
        private const val SEPARATOR = "$"
        private const val SALT_BYTES = 16
        private const val DERIVED_BITS = 256

        /** Vérifié pendant la frappe : la dérivation reste brève. La barrière est le coffre de cet appareil, pas elle. */
        private const val ITERATIONS = 2_000
        private const val MAX_ITERATIONS = 1_000_000
        private val encoder = Base64.getEncoder().withoutPadding()

        internal fun derive(normalized: String): ProtectedChatsCredential {
            val salt = ByteArray(SALT_BYTES).also(SecureRandom()::nextBytes)
            return ProtectedChatsCredential(salt, derivation(normalized, salt, ITERATIONS), ITERATIONS)
        }

        public fun decode(encoded: String): ProtectedChatsCredential? {
            val parts = encoded.split(SEPARATOR)
            if (parts.size != 4 || parts[0] != VERSION) return null
            val iterations = parts[1].toIntOrNull()?.takeIf { it in 1..MAX_ITERATIONS } ?: return null
            val salt = bytes(parts[2]) ?: return null
            val derived = bytes(parts[3])?.takeIf { it.size * Byte.SIZE_BITS == DERIVED_BITS } ?: return null
            return ProtectedChatsCredential(salt, derived, iterations)
        }

        private fun bytes(text: String): ByteArray? = try {
            Base64.getDecoder().decode(text).takeIf { it.isNotEmpty() }
        } catch (_: IllegalArgumentException) {
            null
        }

        private fun derivation(text: String, salt: ByteArray, iterations: Int): ByteArray {
            val spec = PBEKeySpec(text.toCharArray(), salt, iterations, DERIVED_BITS)
            return try {
                SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
            } finally {
                spec.clearPassword()
            }
        }
    }
}

/** Le code choisi, tapé deux fois. */
public data class ProtectedChatsCodeDraft(val first: String = "", val second: String = "") {

    public val isReady: Boolean
        get() = ProtectedChatsCode.isLongEnough(first) &&
            ProtectedChatsCode.normalized(first) == ProtectedChatsCode.normalized(second)

    /** La seconde saisie s'écarte de la première. Encore incomplète, elle ne s'en écarte pas. */
    public val diverges: Boolean
        get() = !ProtectedChatsCode.normalized(first).startsWith(ProtectedChatsCode.normalized(second))

    override fun toString(): String = "ProtectedChatsCodeDraft"
}
