package me.meeshy.core.e2ee.verification

import java.io.ByteArrayOutputStream
import java.text.Normalizer
import java.util.Base64

/**
 * Un appareil tel que la comparaison l'authentifie (spec 2026-11-17 § 4.1), miroir de `DeviceDescriptor`
 * (`packages/shared/encryption/device-verification/descriptor.ts`). Un libellé vide s'écrit en OMETTANT le champ (`null`).
 */
public data class VerificationDescriptor(
    val userId: String,
    val deviceId: Int,
    val registrationId: Int,
    val identityKey: String,
    val platform: String,
    val label: String? = null,
)

/** La raison pour laquelle un descripteur reçu est refusé ; [field] est le nom du champ fautif au fil. */
public enum class DescriptorProblem(public val field: String) {
    USER_ID("userId"),
    DEVICE_ID("deviceId"),
    REGISTRATION_ID("registrationId"),
    IDENTITY_KEY("identityKey"),
    PLATFORM("platform"),
    LABEL("label"),
}

/** Une forme refusée : elle ne se calcule pas, elle se refuse (`cancel(unexpected-message)`, jamais corrigée). */
public class DeviceVerificationFormException(public val field: String) : IllegalArgumentException("device verification: invalid $field")

/** Le base64 CANONIQUE (RFC 4648 § 4, remplissage complet) : décodé puis réencodé identique, sinon refus. */
public object CanonicalBase64 {
    private val ALPHABET = Regex("^[A-Za-z0-9+/]*={0,2}$")

    public fun decode(text: String, length: Int? = null): ByteArray? {
        if (text.length % 4 != 0 || !ALPHABET.matches(text)) return null
        val bytes = try {
            Base64.getDecoder().decode(text)
        } catch (_: IllegalArgumentException) {
            return null
        }
        if (Base64.getEncoder().encodeToString(bytes) != text) return null
        return bytes.takeIf { length == null || it.size == length }
    }

    public fun encode(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)
}

public object DeviceDescriptorCodec {
    public const val PROTOCOL: String = "meeshy-device-verification:v1"
    public val PLATFORMS: Set<String> = setOf("ios", "macos", "android", "web")
    public const val IDENTITY_KEY_BYTES: Int = 33
    private const val IDENTITY_KEY_TYPE: Byte = 0x05
    private const val LABEL_MAX_UTF16 = 64
    private val OBJECT_ID = Regex("^[0-9a-f]{24}$")
    private val CONTROL = Regex("[\\u0000-\\u001f\\u007f-\\u009f]")

    public fun identityKeyBytes(text: String): ByteArray? =
        CanonicalBase64.decode(text, IDENTITY_KEY_BYTES)?.takeIf { it[0] == IDENTITY_KEY_TYPE }

    private fun hasLoneSurrogate(text: String): Boolean {
        var i = 0
        while (i < text.length) {
            val c = text[i]
            when {
                Character.isHighSurrogate(c) -> if (i + 1 < text.length && Character.isLowSurrogate(text[i + 1])) i++ else return true
                Character.isLowSurrogate(c) -> return true
            }
            i++
        }
        return false
    }

    /** Scalaires bien formés, NFC, aucun contrôle, 1 à 64 unités UTF-16 ; absent = champ omis. */
    public fun labelIsValid(label: String?): Boolean = when {
        label == null -> true
        label.isEmpty() -> false
        hasLoneSurrogate(label) -> false
        Normalizer.normalize(label, Normalizer.Form.NFC) != label -> false
        CONTROL.containsMatchIn(label) -> false
        else -> label.length <= LABEL_MAX_UTF16
    }

    /** La validation d'un descripteur reçu (§ 4.1, § 4.8) : la raison du refus, ou `null`. */
    public fun problem(device: VerificationDescriptor): DescriptorProblem? = when {
        !OBJECT_ID.matches(device.userId) -> DescriptorProblem.USER_ID
        device.deviceId !in 1..127 -> DescriptorProblem.DEVICE_ID
        device.registrationId !in 1..16383 -> DescriptorProblem.REGISTRATION_ID
        identityKeyBytes(device.identityKey) == null -> DescriptorProblem.IDENTITY_KEY
        device.platform !in PLATFORMS -> DescriptorProblem.PLATFORM
        !labelIsValid(device.label) -> DescriptorProblem.LABEL
        else -> null
    }

    internal fun u32(value: Int): ByteArray =
        byteArrayOf((value ushr 24).toByte(), (value ushr 16).toByte(), (value ushr 8).toByte(), value.toByte())

    internal fun concat(vararg parts: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        parts.forEach { out.write(it) }
        return out.toByteArray()
    }

    /** `LP(b) = u32(longueur de b) ‖ b`. */
    internal fun lengthPrefixed(bytes: ByteArray): ByteArray = concat(u32(bytes.size), bytes)

    /**
     * `enc(X) = LP(ascii(userId)) ‖ u32(deviceId) ‖ u32(registrationId) ‖ LP(identityKey) ‖ LP(utf8(platform)) ‖ LP(utf8(label ?? ""))`.
     * Refuse un descripteur hors forme : rien n'est normalisé.
     */
    public fun encode(device: VerificationDescriptor): ByteArray {
        problem(device)?.let { throw DeviceVerificationFormException(it.field) }
        val key = identityKeyBytes(device.identityKey) ?: throw DeviceVerificationFormException(DescriptorProblem.IDENTITY_KEY.field)
        return concat(
            lengthPrefixed(device.userId.toByteArray(Charsets.US_ASCII)),
            u32(device.deviceId),
            u32(device.registrationId),
            lengthPrefixed(key),
            lengthPrefixed(device.platform.toByteArray(Charsets.UTF_8)),
            lengthPrefixed((device.label ?: "").toByteArray(Charsets.UTF_8)),
        )
    }

    /** Le pair n'est jamais moi (§ 4.4) : ni ma place, ni ma clé. */
    public fun isSelf(peer: VerificationDescriptor, self: VerificationDescriptor): Boolean =
        peer.deviceId == self.deviceId || peer.identityKey == self.identityKey
}
