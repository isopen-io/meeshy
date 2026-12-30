package me.meeshy.sdk.model.lock

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/** La dérivation lente et salée de tout code gardé par l'appareil : PBKDF2-HMAC-SHA256. */
internal object PinDerivation {
    const val DERIVED_BYTES: Int = 32
    private const val SALT_BYTES = 16

    fun salt(): ByteArray = ByteArray(SALT_BYTES).also(SecureRandom()::nextBytes)

    fun derive(text: String, salt: ByteArray, iterations: Int): ByteArray {
        val spec = PBEKeySpec(text.toCharArray(), salt, iterations, DERIVED_BYTES * Byte.SIZE_BITS)
        return try {
            SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        } finally {
            spec.clearPassword()
        }
    }

    fun bytes(text: String): ByteArray? = try {
        Base64.getDecoder().decode(text).takeIf { it.isNotEmpty() }
    } catch (_: IllegalArgumentException) {
        null
    }
}

/**
 * Ce que le coffre garde d'un code PIN (#15076, miroir `ConversationPinCredential` d'iOS) : jamais le code, jamais son
 * SHA-256 nu. Chaque code a son propre sel : `pbkdf2-sha256$<itérations>$<sel>$<dérivé>`.
 *
 * Un code à quatre chiffres n'a que dix mille valeurs : la dérivation renchérit la copie du coffre, elle ne l'arrête pas. La
 * barrière de l'appareil est [ConversationPinThrottle].
 *
 * Le SHA-256 nu des versions antérieures se lit toujours ; il se réécrit à la première saisie juste ([needsUpgrade]), le
 * code en clair n'étant connu que là.
 */
public class ConversationPinCredential private constructor(
    private val salt: ByteArray?,
    private val digest: ByteArray,
    private val iterations: Int,
) {
    public val encoded: String
        get() = if (salt == null) hex(digest) else listOf(SCHEME, iterations.toString(), base64(salt), base64(digest)).joinToString(SEPARATOR)

    public fun matches(pin: String): Boolean = MessageDigest.isEqual(
        digest,
        if (salt == null) sha256(pin) else PinDerivation.derive(pin, salt, iterations),
    )

    public fun needsUpgrade(target: Int): Boolean = salt == null || iterations < target

    override fun toString(): String = "ConversationPinCredential"

    public companion object {
        /** Comme sur iPhone. Loin d'être instantané : jamais sur le fil principal. */
        public const val ITERATIONS: Int = 100_000
        private const val MAX_ITERATIONS = 10_000_000
        private const val SCHEME = "pbkdf2-sha256"
        private const val SEPARATOR = "$"

        public fun derive(pin: String, iterations: Int = ITERATIONS): ConversationPinCredential {
            val salt = PinDerivation.salt()
            return ConversationPinCredential(salt, PinDerivation.derive(pin, salt, iterations), iterations)
        }

        /** `null` : ce n'est pas un code. */
        public fun decode(stored: String): ConversationPinCredential? = derived(stored) ?: legacy(stored)

        private fun derived(stored: String): ConversationPinCredential? {
            val parts = stored.split(SEPARATOR)
            if (parts.size != 4 || parts[0] != SCHEME) return null
            val iterations = parts[1].toIntOrNull()?.takeIf { it in 1..MAX_ITERATIONS } ?: return null
            val salt = PinDerivation.bytes(parts[2]) ?: return null
            val digest = PinDerivation.bytes(parts[3])?.takeIf { it.size == PinDerivation.DERIVED_BYTES } ?: return null
            return ConversationPinCredential(salt, digest, iterations)
        }

        private fun legacy(stored: String): ConversationPinCredential? {
            val isHash = stored.length == PinDerivation.DERIVED_BYTES * 2 && stored.all { it in '0'..'9' || it.lowercaseChar() in 'a'..'f' }
            if (!isHash) return null
            val digest = stored.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
            return ConversationPinCredential(salt = null, digest = digest, iterations = 0)
        }

        private fun sha256(pin: String): ByteArray = MessageDigest.getInstance("SHA-256").digest(pin.toByteArray(Charsets.UTF_8))

        private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

        private fun base64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)
    }
}
