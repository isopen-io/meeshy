package me.meeshy.core.e2ee.verification

import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import me.meeshy.core.e2ee.verification.DeviceDescriptorCodec.concat
import me.meeshy.core.e2ee.verification.DeviceDescriptorCodec.lengthPrefixed

/** Ce que les deux appareils ont échangé : la transaction, les deux descripteurs et les deux aléas. */
public class VerificationInputs(
    public val tx: ByteArray,
    public val initiator: VerificationDescriptor,
    public val initiatorNonce: ByteArray,
    public val responder: VerificationDescriptor,
    public val responderNonce: ByteArray,
)

/** Tout ce qu'un appareil calcule une fois l'engagement ouvert. [code] : 6 octets comparés ; [ack] : 2 octets de l'accusé. */
public class VerificationOutput(
    public val initiatorDescriptor: ByteArray,
    public val responderDescriptor: ByteArray,
    public val commitment: ByteArray,
    public val transcriptSha256: ByteArray,
    public val okm: ByteArray,
    public val code: ByteArray,
    public val ack: ByteArray,
)

/**
 * L'ENGAGEMENT, la TRANSCRIPTION, le CODE et l'ACCUSÉ (spec 2026-11-17 § 4.4), miroir de `sas.ts` :
 *
 *   C   = SHA-256( LP("…|commitment") ‖ LP(tx) ‖ LP(enc(I)) ‖ LP(nonce_I) )
 *   T   = LP("…|transcript") ‖ LP(tx) ‖ LP(enc(I)) ‖ LP(enc(R)) ‖ LP(C)
 *   OKM = HKDF-SHA-256(IKM = nonce_I ‖ nonce_R, sel = 32 octets nuls, info = "…|sas" ‖ SHA-256(T), L = 8)
 *
 * Aucune primitive maison : `MessageDigest` et `Mac` de la JCE. `nonce_I` est un secret jusqu'à `reveal` : il n'entre dans
 * aucun message d'erreur.
 */
public object DeviceVerificationSas {
    public const val TX_BYTES: Int = 16
    public const val NONCE_BYTES: Int = 32
    public const val COMMITMENT_BYTES: Int = 32
    private const val CODE_BYTES = 6
    private const val OKM_BYTES = 8
    private val SALT = ByteArray(32)
    private val COMMITMENT_LABEL = "${DeviceDescriptorCodec.PROTOCOL}|commitment".toByteArray(Charsets.UTF_8)
    private val TRANSCRIPT_LABEL = "${DeviceDescriptorCodec.PROTOCOL}|transcript".toByteArray(Charsets.UTF_8)
    private val SAS_LABEL = "${DeviceDescriptorCodec.PROTOCOL}|sas".toByteArray(Charsets.UTF_8)

    private fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)

    private fun hmac(key: ByteArray, data: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(key, "HmacSHA256")) }.doFinal(data)

    /** HKDF-SHA-256 (RFC 5869) pour une sortie d'au plus 32 octets : un seul bloc. */
    private fun hkdf(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int): ByteArray {
        require(length in 1..32)
        return hmac(hmac(salt, ikm), concat(info, byteArrayOf(1))).copyOf(length)
    }

    private fun sized(bytes: ByteArray, size: Int, field: String): ByteArray {
        if (bytes.size != size) throw DeviceVerificationFormException(field)
        return bytes
    }

    public fun commitment(tx: ByteArray, initiator: VerificationDescriptor, initiatorNonce: ByteArray): ByteArray = sha256(
        concat(
            lengthPrefixed(COMMITMENT_LABEL),
            lengthPrefixed(sized(tx, TX_BYTES, "tx")),
            lengthPrefixed(DeviceDescriptorCodec.encode(initiator)),
            lengthPrefixed(sized(initiatorNonce, NONCE_BYTES, "nonce")),
        ),
    )

    /** Le répondeur recalcule `C` depuis la `request` reçue et le `nonce` de `reveal` : un message réécrit ne l'ouvre pas. */
    public fun opensCommitment(tx: ByteArray, initiator: VerificationDescriptor, initiatorNonce: ByteArray, commitment: ByteArray): Boolean =
        MessageDigest.isEqual(commitment(tx, initiator, initiatorNonce), commitment)

    public fun derive(inputs: VerificationInputs): VerificationOutput {
        val initiatorDescriptor = DeviceDescriptorCodec.encode(inputs.initiator)
        val responderDescriptor = DeviceDescriptorCodec.encode(inputs.responder)
        val commitment = commitment(inputs.tx, inputs.initiator, inputs.initiatorNonce)
        val transcript = sha256(
            concat(
                lengthPrefixed(TRANSCRIPT_LABEL),
                lengthPrefixed(inputs.tx),
                lengthPrefixed(initiatorDescriptor),
                lengthPrefixed(responderDescriptor),
                lengthPrefixed(commitment),
            ),
        )
        val okm = hkdf(
            ikm = concat(inputs.initiatorNonce, sized(inputs.responderNonce, NONCE_BYTES, "nonce")),
            salt = SALT,
            info = concat(SAS_LABEL, transcript),
            length = OKM_BYTES,
        )
        return VerificationOutput(initiatorDescriptor, responderDescriptor, commitment, transcript, okm, okm.copyOfRange(0, CODE_BYTES), okm.copyOfRange(CODE_BYTES, OKM_BYTES))
    }
}

/** Le code et l'accusé tels que les deux écrans les montrent : 7 émojis ou 3 nombres ; 2 émojis ou 1 nombre. */
public object SasRendering {
    private fun Byte.u(): Int = toInt() and 0xff

    /** 42 premiers bits, 7 groupes de 6 bits, poids fort d'abord : des index dans la table de 64 émojis. */
    public fun emojiIndexes(code: ByteArray): List<Int> {
        require(code.size == 6)
        val bits = code.fold(0L) { acc, b -> (acc shl 8) or b.u().toLong() }
        return (0 until 7).map { ((bits ushr (48 - 6 * (it + 1))) and 0x3f).toInt() }
    }

    public fun decimal(code: ByteArray): List<Int> {
        require(code.size == 6)
        val b = code.map { it.u() }
        return listOf(
            ((b[0] shl 5) or (b[1] shr 3)) + 1000,
            (((b[1] and 7) shl 10) or (b[2] shl 2) or (b[3] shr 6)) + 1000,
            (((b[3] and 63) shl 7) or (b[4] shr 1)) + 1000,
        )
    }

    public fun ackEmojiIndexes(ack: ByteArray): List<Int> {
        require(ack.size == 2)
        val a0 = ack[0].u()
        val a1 = ack[1].u()
        return listOf(a0 shr 2, ((a0 and 3) shl 4) or (a1 shr 4))
    }

    public fun ackDecimal(ack: ByteArray): Int {
        require(ack.size == 2)
        return ((ack[0].u() shl 5) or (ack[1].u() shr 3)) + 1000
    }
}
