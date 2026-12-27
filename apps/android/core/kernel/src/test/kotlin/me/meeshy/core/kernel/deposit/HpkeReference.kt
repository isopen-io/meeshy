package me.meeshy.core.kernel.deposit

import java.math.BigInteger
import java.security.KeyFactory
import java.security.spec.NamedParameterSpec
import java.security.spec.XECPrivateKeySpec
import java.security.spec.XECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * L'ouverture HPKE de la RFC 9180 (mode base, X25519-HKDF-SHA256 / HKDF-SHA256 / AES-256-GCM, séquence 0), écrite sur la
 * seule JDK : rien de libsignal. Un sceau qu'elle ouvre s'ouvre donc ailleurs que dans la bibliothèque qui l'a fait.
 */
internal object HpkeReference {
    private const val TYPE: Byte = 1
    private const val KEY_SIZE = 32
    private val kem = "KEM".encodeToByteArray() + byteArrayOf(0, 0x20)
    private val suite = "HPKE".encodeToByteArray() + byteArrayOf(0, 0x20, 0, 1, 0, 2)
    private val basePoint = ByteArray(KEY_SIZE).also { it[0] = 9 }

    fun open(sealed: ByteArray, privateKey: ByteArray, info: ByteArray, aad: ByteArray): ByteArray {
        check(sealed[0] == TYPE)
        val enc = sealed.copyOfRange(1, 1 + KEY_SIZE)
        val dh = agree(privateKey, enc)
        val shared = expand(extract(ByteArray(0), kem, "eae_prk", dh), kem, "shared_secret", enc + agree(privateKey, basePoint), KEY_SIZE)
        val context = byteArrayOf(0) + extract(ByteArray(0), suite, "psk_id_hash", ByteArray(0)) + extract(ByteArray(0), suite, "info_hash", info)
        val secret = extract(shared, suite, "secret", ByteArray(0))
        return Cipher.getInstance("AES/GCM/NoPadding").run {
            init(Cipher.DECRYPT_MODE, SecretKeySpec(expand(secret, suite, "key", context, KEY_SIZE), "AES"), GCMParameterSpec(128, expand(secret, suite, "base_nonce", context, 12)))
            updateAAD(aad)
            doFinal(sealed.copyOfRange(1 + KEY_SIZE, sealed.size))
        }
    }

    private fun agree(privateKey: ByteArray, publicKey: ByteArray): ByteArray {
        val keys = KeyFactory.getInstance("X25519")
        return KeyAgreement.getInstance("X25519").run {
            init(keys.generatePrivate(XECPrivateKeySpec(NamedParameterSpec.X25519, privateKey)))
            doPhase(keys.generatePublic(XECPublicKeySpec(NamedParameterSpec.X25519, BigInteger(1, publicKey.reversedArray()))), true)
            generateSecret()
        }
    }

    private fun hmac(key: ByteArray, data: ByteArray): ByteArray = Mac.getInstance("HmacSHA256").run {
        init(SecretKeySpec(if (key.isEmpty()) ByteArray(KEY_SIZE) else key, "HmacSHA256"))
        doFinal(data)
    }

    private fun extract(salt: ByteArray, suite: ByteArray, label: String, ikm: ByteArray): ByteArray =
        hmac(salt, "HPKE-v1".encodeToByteArray() + suite + label.encodeToByteArray() + ikm)

    /** Un seul bloc suffit : aucune sortie d'ici ne dépasse 32 octets. */
    private fun expand(prk: ByteArray, suite: ByteArray, label: String, info: ByteArray, size: Int): ByteArray =
        hmac(prk, byteArrayOf(0, size.toByte()) + "HPKE-v1".encodeToByteArray() + suite + label.encodeToByteArray() + info + byteArrayOf(1)).copyOf(size)
}
