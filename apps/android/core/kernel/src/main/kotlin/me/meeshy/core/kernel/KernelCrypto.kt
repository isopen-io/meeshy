package me.meeshy.core.kernel

import me.meeshy.core.crypto.primitives.AesGcmCombined
import me.meeshy.core.crypto.primitives.HkdfSha256
import me.meeshy.core.crypto.primitives.SecureRandomSource

/**
 * My Kernel — la cryptographie de l'appareil, fil à fil avec `KernelCrypto.swift` (vecteurs communs :
 * `packages/shared/fixtures/kernel-crypto.vectors.json`). Fonctions PURES : aucune clé n'est écrite, aucun réseau.
 *
 * ```
 * code ──OPAQUE──▶ export_key ──HKDF──▶ KEK(cible)
 * KEK(VAULT) ──AES-256-GCM──▶ MK (clé maîtresse, 256 bits, tirée ici)
 * MK ──▶ CK(catégorie)  héritée : CK scellée par MK
 *                       code propre : CK scellée par HKDF(MK ‖ export_key(catégorie)), et une copie sous MK seule (#26902)
 * CK ──▶ DEK (une par élément) ──▶ manifeste + segments de 1 Mio
 * ```
 *
 * Chaque scellement porte des données associées qui nomment ce qu'il scelle : une clé de catégorie ne se rejoue
 * pas comme clé maîtresse, un segment ne change ni de place ni de rang (dernier ou non), une DEK ne passe pas
 * d'un élément à l'autre.
 */
public object KernelCrypto {
    public const val VERSION: Int = 1
    /** Taille d'un segment EN CLAIR. */
    public const val SEGMENT_SIZE: Int = 1_048_576
    /** Surcoût AES-GCM d'un segment scellé (nonce 12 + tag 16). */
    public const val SEAL_OVERHEAD: Int = 28
    public const val SEALED_SEGMENT_SIZE: Int = SEGMENT_SIZE + SEAL_OVERHEAD
    /** Segments par part envoyée (7 × 1 Mio scellés < 8 Mio, la limite de la passerelle). */
    public const val SEGMENTS_PER_PART: Int = 7
    /** Parts au plus par élément (`KERNEL_MAX_PARTS` de la passerelle). */
    public const val MAX_PARTS: Int = 512
    /** Le plus grand contenu EN CLAIR que la passerelle accepte : 512 parts de 7 Mio. */
    public const val MAX_PLAIN_SIZE: Long = MAX_PARTS.toLong() * SEGMENTS_PER_PART * SEGMENT_SIZE

    private const val KEY_SIZE = 32
    private val salt = "meeshy-kernel/v1".encodeToByteArray()
    private val aes = AesGcmCombined()

    // Clés

    public fun randomKey(): ByteArray = SecureRandomSource.nextBytes(KEY_SIZE)

    /** La KEK d'une porte (`VAULT` ou une catégorie), dérivée de l'export_key OPAQUE (64 octets). */
    public fun kek(exportKey: ByteArray, target: String): ByteArray =
        HkdfSha256.derive(exportKey, salt, "kek:$target".encodeToByteArray(), KEY_SIZE)

    /** La clé qui scelle celle d'un dossier à code propre : il faut MK ET le code du dossier. Une copie sous MK seule l'accompagne ([sealRecoveryKey]). */
    public fun ownCategoryWrappingKey(masterKey: ByteArray, categoryExportKey: ByteArray, category: String): ByteArray {
        val ikm = masterKey + categoryExportKey
        try {
            return HkdfSha256.derive(ikm, salt, "ck-own:$category".encodeToByteArray(), KEY_SIZE)
        } finally {
            ikm.fill(0)
        }
    }

    // Scellement de clés

    public fun wrapMasterKey(masterKey: ByteArray, kek: ByteArray): String =
        KernelBase64Url.encode(seal(live(masterKey), kek, "mk:v$VERSION"))

    public fun unwrapMasterKey(wrapped: String, kek: ByteArray): ByteArray = open(decode(wrapped), kek, "mk:v$VERSION")

    public fun wrapCategoryKey(categoryKey: ByteArray, key: ByteArray, category: String): String =
        KernelBase64Url.encode(seal(live(categoryKey), key, "ck:$category:v$VERSION"))

    public fun unwrapCategoryKey(wrapped: String, key: ByteArray, category: String): ByteArray =
        open(decode(wrapped), key, "ck:$category:v$VERSION")

    public fun wrapItemKey(dek: ByteArray, categoryKey: ByteArray, clientItemId: String): String =
        KernelBase64Url.encode(seal(live(dek), categoryKey, "dek:$clientItemId:v$VERSION"))

    public fun unwrapItemKey(wrapped: String, categoryKey: ByteArray, clientItemId: String): ByteArray =
        open(decode(wrapped), categoryKey, "dek:$clientItemId:v$VERSION")

    // Code de dossier oublié (#26902)

    /** La clé qui scelle la copie de la clé d'un dossier : MK seule, donc le code du Kernel suffit à le rouvrir (RFC 5869). */
    public fun recoveryWrappingKey(masterKey: ByteArray, folder: String): ByteArray =
        HkdfSha256.derive(live(masterKey), salt, "ck-recovery:$folder".encodeToByteArray(), KEY_SIZE)

    /** Liée au dossier et à l'époque du coffre : elle ne se rejoue ni pour un autre dossier, ni dans un coffre recréé. */
    public fun sealRecoveryKey(categoryKey: ByteArray, masterKey: ByteArray, folder: String, epoch: Int): String {
        val wrapping = recoveryWrappingKey(masterKey, folder)
        try {
            return sealBound(categoryKey, wrapping, recoveryAad(folder, epoch))
        } finally {
            wrapping.fill(0)
        }
    }

    public fun openRecoveryKey(sealed: String, masterKey: ByteArray, folder: String, epoch: Int): ByteArray {
        val wrapping = recoveryWrappingKey(masterKey, folder)
        try {
            return openBound(sealed, wrapping, recoveryAad(folder, epoch))
        } finally {
            wrapping.fill(0)
        }
    }

    private fun recoveryAad(folder: String, epoch: Int): String = "ck-recovery:$folder:$epoch:v$VERSION"

    // Ajout sans code (#25158)

    /** Scelle 32 octets de clé, ou un réglage, sous une AAD que [me.meeshy.core.kernel.deposit] compose. */
    internal fun sealBound(plain: ByteArray, key: ByteArray, aad: String): String = KernelBase64Url.encode(seal(live(plain), key, aad))

    internal fun openBound(sealed: String, key: ByteArray, aad: String): ByteArray = open(decode(sealed), key, aad)

    // Manifeste

    public fun sealManifest(manifest: KernelManifest, dek: ByteArray): String =
        sealManifestJson(KernelManifest.encodeToJson(manifest), dek)

    public fun openManifest(sealed: String, dek: ByteArray): KernelManifest {
        return KernelManifest.decodeFromJson(openManifestJson(sealed, dek)) ?: throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
    }

    /** Le manifeste d'un élément gardé (`KEPT`) : mêmes octets associés, un JSON que l'appelant compose et lit. */
    internal fun sealManifestJson(json: String, dek: ByteArray): String =
        KernelBase64Url.encode(seal(json.encodeToByteArray(), dek, "manifest:v$VERSION"))

    internal fun openManifestJson(sealed: String, dek: ByteArray): String =
        open(decode(sealed), dek, "manifest:v$VERSION").decodeToString()

    // Contenu en segments

    /** Nombre de segments d'un contenu de [plainSize] octets (au moins un, même vide). */
    public fun segmentCount(plainSize: Long): Long = maxOf(1L, (plainSize + SEGMENT_SIZE - 1) / SEGMENT_SIZE)

    public fun partCount(plainSize: Long): Int = ((segmentCount(plainSize) + SEGMENTS_PER_PART - 1) / SEGMENTS_PER_PART).toInt()

    public fun cipherSize(plainSize: Long): Long = plainSize + segmentCount(plainSize) * SEAL_OVERHEAD

    public fun sealSegment(plain: ByteArray, index: Long, isLast: Boolean, dek: ByteArray): ByteArray =
        seal(plain, dek, segmentAad(index, isLast))

    public fun openSegment(sealed: ByteArray, index: Long, isLast: Boolean, dek: ByteArray): ByteArray =
        open(sealed, dek, segmentAad(index, isLast))

    /** Scelle un contenu en mémoire et le découpe en parts prêtes à l'envoi. Un envoi préfère [sealPart]. */
    public fun sealParts(plain: ByteArray, dek: ByteArray): List<ByteArray> {
        val source = KernelPlainSource.of(plain)
        return (0 until partCount(plain.size.toLong())).map { sealPart(source, it, dek) }
    }

    /**
     * Scelle la part [part] seule — les mêmes segments, aux mêmes rangs, que [sealParts] — pour qu'un envoi
     * ne tienne qu'une part scellée à la fois : la mémoire reste bornée à une part, quelle que soit la source.
     */
    public fun sealPart(source: KernelPlainSource, part: Int, dek: ByteArray): ByteArray {
        val count = segmentCount(source.size)
        val first = part.toLong() * SEGMENTS_PER_PART
        if (part < 0 || first >= count) throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
        val last = minOf(first + SEGMENTS_PER_PART, count)
        val sealed = ArrayList<ByteArray>((last - first).toInt())
        for (index in first until last) {
            val start = index * SEGMENT_SIZE
            val length = minOf(SEGMENT_SIZE.toLong(), source.size - start).toInt()
            sealed += sealSegment(source.read(start, length), index, index == count - 1, dek)
        }
        return concat(sealed)
    }

    /**
     * Ouvre les parts concaténées dans l'ordre. Échoue si un segment manque, est déplacé, ou si le contenu a été
     * tronqué (le dernier porte son rang).
     */
    public fun openParts(parts: List<ByteArray>, dek: ByteArray): ByteArray {
        val sealed = concat(parts)
        val plain = ArrayList<ByteArray>()
        try {
            var offset = 0
            var index = 0L
            while (offset < sealed.size) {
                val end = minOf(offset + SEALED_SEGMENT_SIZE, sealed.size)
                plain += openSegment(sealed.copyOfRange(offset, end), index, end == sealed.size, dek)
                offset = end
                index++
            }
            if (index == 0L) throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
            return concat(plain)
        } finally {
            plain.forEach { it.fill(0) }
        }
    }

    /**
     * Ouvre la part [part] seule d'un contenu de [plainSize] octets — taille lue dans un manifeste DÉCHIFFRÉ, jamais
     * servie. Une part tronquée, rallongée ou déplacée échoue.
     */
    public fun openPart(sealed: ByteArray, part: Int, plainSize: Long, dek: ByteArray): ByteArray {
        val count = segmentCount(plainSize)
        val first = part.toLong() * SEGMENTS_PER_PART
        if (part < 0 || first >= count) throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
        val last = minOf(first + SEGMENTS_PER_PART, count)
        val length = (minOf(last * SEGMENT_SIZE, plainSize) - first * SEGMENT_SIZE).toInt()
        if (sealed.size.toLong() != length + (last - first) * SEAL_OVERHEAD) throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
        val plain = ByteArray(length)
        for (index in first until last) {
            val slot = (index - first).toInt()
            val from = slot * SEALED_SEGMENT_SIZE
            val segment = openSegment(sealed.copyOfRange(from, minOf(from + SEALED_SEGMENT_SIZE, sealed.size)), index, index == count - 1, dek)
            segment.copyInto(plain, slot * SEGMENT_SIZE)
            segment.fill(0)
        }
        return plain
    }

    // Primitives

    private fun segmentAad(index: Long, isLast: Boolean): String = "seg:$index:${if (isLast) 1 else 0}:v$VERSION"

    private fun seal(plain: ByteArray, key: ByteArray, aad: String): ByteArray {
        if (key.size != KEY_SIZE) throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
        return aes.seal(live(key), plain, aad.encodeToByteArray())
    }

    /** Une clé déjà effacée ne scelle rien et ne s'enveloppe pas. */
    private fun live(key: ByteArray): ByteArray {
        if (key.all { it == 0.toByte() }) throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
        return key
    }

    private fun open(sealed: ByteArray, key: ByteArray, aad: String): ByteArray {
        if (sealed.size < SEAL_OVERHEAD || key.size != KEY_SIZE) throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)
        return aes.open(key, sealed, aad.encodeToByteArray()) ?: throw KernelCryptoException(KernelCryptoException.Failure.AUTHENTICATION)
    }

    private fun decode(base64Url: String): ByteArray =
        KernelBase64Url.decode(base64Url) ?: throw KernelCryptoException(KernelCryptoException.Failure.MALFORMED)

    private fun concat(chunks: List<ByteArray>): ByteArray {
        val out = ByteArray(chunks.sumOf { it.size })
        var offset = 0
        chunks.forEach { chunk ->
            chunk.copyInto(out, offset)
            offset += chunk.size
        }
        return out
    }
}

/** Un refus de [KernelCrypto] : jamais une clé, un texte clair ni des octets dans le message. */
public class KernelCryptoException(public val failure: Failure) : Exception("kernel crypto: ${failure.name.lowercase()}") {
    public enum class Failure { MALFORMED, AUTHENTICATION }
}

/** Le contenu en clair, lu par fenêtres : un fichier de plusieurs Gio se scelle part après part sans tenir en mémoire. */
public interface KernelPlainSource {
    public val size: Long

    public fun read(offset: Long, length: Int): ByteArray

    public companion object {
        public fun of(bytes: ByteArray): KernelPlainSource = object : KernelPlainSource {
            override val size: Long = bytes.size.toLong()
            override fun read(offset: Long, length: Int): ByteArray = bytes.copyOfRange(offset.toInt(), offset.toInt() + length)
        }
    }
}
