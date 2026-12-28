package me.meeshy.core.kernel.deposit

import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelCryptoException
import org.signal.libsignal.protocol.InvalidKeyException
import org.signal.libsignal.protocol.InvalidMessageException
import org.signal.libsignal.protocol.ecc.ECPrivateKey
import org.signal.libsignal.protocol.ecc.ECPublicKey

/**
 * Le sceau HPKE d'un ajout sans code (RFC 9180, mode base, X25519-HKDF-SHA256 / HKDF-SHA256 / AES-256-GCM), par
 * libsignal. SEUL endroit de l'app Android qui scelle ou ouvre pour une clé de dépôt ; une garde de source y veille.
 */
public object KernelDepositBox {
    public const val INFO: String = "meeshy-kernel/deposit-dek/v1"
    private const val DEK_SIZE = 32

    public class KeyPair(public val privateKey: ByteArray, public val publicKey: ByteArray)

    public fun generate(): KeyPair = ECPrivateKey.generate().let { KeyPair(it.serialize(), it.getPublicKey().serialize()) }

    public fun publicKey(privateKey: ByteArray): ByteArray = guarded { ECPrivateKey(privateKey).getPublicKey().serialize() }

    public fun seal(dek: ByteArray, publicKey: ByteArray, aad: String): String =
        KernelBase64Url.encode(guarded { ECPublicKey(publicKey).seal(dek, INFO.encodeToByteArray(), aad.encodeToByteArray()) })

    /** La clé d'un élément, à effacer après usage. */
    public fun open(sealed: String, privateKey: ByteArray, aad: String): ByteArray {
        val bytes = KernelBase64Url.decode(sealed) ?: throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
        val dek = openSealed(bytes, privateKey, INFO.encodeToByteArray(), aad.encodeToByteArray())
        if (dek.size != DEK_SIZE) throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
        return dek
    }

    internal fun openSealed(sealed: ByteArray, privateKey: ByteArray, info: ByteArray, aad: ByteArray): ByteArray =
        guarded { ECPrivateKey(privateKey).open(sealed, info, aad) }

    /** Les refus de libsignal, rendus comme ceux de [me.meeshy.core.kernel.KernelCrypto] : rien de scellé dans le message. */
    private inline fun <T> guarded(block: () -> T): T = try {
        block()
    } catch (_: InvalidKeyException) {
        throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
    } catch (_: InvalidMessageException) {
        throw KernelCryptoException(KernelCryptoException.Failure.AUTHENTICATION)
    } catch (_: IllegalArgumentException) {
        throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
    }
}
