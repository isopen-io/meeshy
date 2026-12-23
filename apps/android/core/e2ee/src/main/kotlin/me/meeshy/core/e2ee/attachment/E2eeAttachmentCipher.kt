package me.meeshy.core.e2ee.attachment

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.pow

/**
 * Ce qu'il faut pour rouvrir UNE pièce : sa clé, le condensat de son blob et sa taille exacte. Voyage dans le pointeur de
 * `E2eeContent`, donc sous libsignal, jamais en clair au serveur ; ne s'imprime jamais.
 */
public class E2eeAttachmentSecret(key: ByteArray, digest: ByteArray, public val size: Long) {
    private val keyBytes = key.copyOf()
    private val digestBytes = digest.copyOf()

    public val key: ByteArray get() = keyBytes.copyOf()
    public val digest: ByteArray get() = digestBytes.copyOf()

    override fun equals(other: Any?): Boolean = other is E2eeAttachmentSecret && size == other.size &&
        MessageDigest.isEqual(keyBytes, other.keyBytes) && MessageDigest.isEqual(digestBytes, other.digestBytes)

    override fun hashCode(): Int = digestBytes.contentHashCode()

    override fun toString(): String = "E2eeAttachmentSecret(size=$size)"
}

/** Pourquoi un blob ne s'ouvre pas ; aucun clair n'en est jamais rendu. */
public enum class E2eeAttachmentRefusal {
    /** Le condensat du blob n'est pas celui que l'expéditeur a scellé : blob altéré ou remplacé. */
    DIGEST_MISMATCH,

    /** Le HMAC ne correspond pas : mauvaise clé, ou blob forgé avec un condensat accordé. */
    MAC_MISMATCH,

    /** Clé, condensat ou blob de forme impossible. */
    MALFORMED,

    /** La taille annoncée dépasse le clair déchiffré. */
    SIZE_MISMATCH,
}

public class E2eeAttachmentException(public val refusal: E2eeAttachmentRefusal) : Exception("e2ee attachment refused: $refusal")

/**
 * **Le format `client-v1` des pièces jointes chiffrées de bout en bout** (#13047), celui de Signal, repris sans réglage :
 * - clé de 64 octets, 32 pour AES-256 et 32 pour HMAC-SHA256 ;
 * - clair complété de zéros à [paddedSize] ;
 * - blob `IV ‖ AES-256-CBC-PKCS7(clair complété) ‖ HMAC-SHA256(IV ‖ chiffré)` ;
 * - condensat SHA-256 du blob entier.
 *
 * L'ouverture vérifie le condensat (temps constant), puis le HMAC (temps constant), et ne déchiffre qu'après. Jumeaux :
 * `E2EEAttachmentCipher.swift` (iOS) et `packages/shared/utils/e2ee-attachment-cipher.ts`, rejoués sur les mêmes vecteurs
 * écrits par OpenSSL (`packages/shared/fixtures/e2ee-attachment/client-v1.vectors.json`). Primitives : `javax.crypto`.
 *
 * Modèle de menace : serveur compromis qui lit le disque (il ne voit que le blob et sa taille arrondie) et qui altère,
 * tronque ou remplace un blob. Composition écrite par Meeshy à partir de primitives standard : surface de revue externe (#3710).
 */
public object E2eeAttachmentCipher {
    public const val SCHEME: String = "client-v1"

    internal const val KEY_BYTES = 64
    internal const val IV_BYTES = 16
    internal const val MAC_BYTES = 32
    internal const val DIGEST_BYTES = 32
    internal const val BLOCK_BYTES = 16
    internal const val CHUNK_BYTES = 64 * 1024
    private const val AES_KEY_BYTES = 32
    private const val PADDED_FLOOR = 541L

    /** La taille que le serveur voit : le clair arrondi au palier de 5 % de Signal, 541 octets au moins. */
    public fun paddedSize(size: Long): Long {
        if (size <= 0) return PADDED_FLOOR
        return maxOf(PADDED_FLOOR, floor(1.05.pow(ceil(ln(size.toDouble()) / ln(1.05)))).toLong())
    }

    /** La taille du blob d'un clair de [size] octets : ce qu'un téléchargement ne dépasse jamais. */
    public fun blobSize(size: Long): Long = IV_BYTES + (paddedSize(size) / BLOCK_BYTES + 1) * BLOCK_BYTES + MAC_BYTES

    /** Chiffre [clear] en flux vers [blob], sous une clé et un IV NEUFS : la seule façon de chiffrer hors des vecteurs. */
    public fun seal(clear: InputStream, blob: OutputStream): E2eeAttachmentSecret = seal(clear, blob, random(KEY_BYTES), random(IV_BYTES))

    /** Clé et IV imposés : VECTEURS DE TEST seulement, jamais l'app. */
    internal fun seal(clear: InputStream, blob: OutputStream, key: ByteArray, iv: ByteArray): E2eeAttachmentSecret {
        require(key.size == KEY_BYTES && iv.size == IV_BYTES) { "client-v1 key or iv of the wrong size" }
        val cipher = aes("AES/CBC/PKCS5Padding", Cipher.ENCRYPT_MODE, key, iv)
        val mac = mac(key)
        val digest = MessageDigest.getInstance("SHA-256")
        fun emit(bytes: ByteArray?, authenticated: Boolean = true) {
            if (bytes == null || bytes.isEmpty()) return
            if (authenticated) mac.update(bytes)
            digest.update(bytes)
            blob.write(bytes)
        }
        emit(iv)
        val buffer = ByteArray(CHUNK_BYTES)
        var size = 0L
        while (true) {
            val read = clear.read(buffer)
            if (read < 0) break
            size += read
            emit(cipher.update(buffer, 0, read))
        }
        var padding = paddedSize(size) - size
        while (padding > 0) {
            val zeros = minOf(padding, CHUNK_BYTES.toLong()).toInt()
            emit(cipher.update(ByteArray(zeros)))
            padding -= zeros
        }
        emit(cipher.doFinal())
        emit(mac.doFinal(), authenticated = false)
        return E2eeAttachmentSecret(key, digest.digest(), size)
    }

    public class Sealed(public val blob: ByteArray, public val secret: E2eeAttachmentSecret)

    public fun seal(clear: ByteArray): Sealed {
        val blob = ByteArrayOutputStream()
        val secret = seal(ByteArrayInputStream(clear), blob)
        return Sealed(blob.toByteArray(), secret)
    }

    /** Le clair entier d'un blob en mémoire, après vérification complète. */
    public fun open(blob: ByteArray, secret: E2eeAttachmentSecret): ByteArray =
        E2eeAttachmentReader(MemoryBlob(blob.copyOf()), secret).use { it.readAll() }

    /** Un blob SUR DISQUE, vérifié en entier, dont le clair se lit par morceaux EN MÉMOIRE : il ne s'écrit nulle part. */
    public fun reader(blob: File, secret: E2eeAttachmentSecret): E2eeAttachmentReader {
        val source = FileBlob(RandomAccessFile(blob, "r"))
        return try {
            E2eeAttachmentReader(source, secret)
        } catch (failure: Throwable) {
            source.close()
            throw failure
        }
    }

    internal fun mac(key: ByteArray): Mac =
        Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(key, AES_KEY_BYTES, KEY_BYTES - AES_KEY_BYTES, "HmacSHA256")) }

    internal fun aes(transformation: String, mode: Int, key: ByteArray, iv: ByteArray): Cipher =
        Cipher.getInstance(transformation).apply { init(mode, SecretKeySpec(key, 0, AES_KEY_BYTES, "AES"), IvParameterSpec(iv)) }

    private fun random(count: Int): ByteArray = ByteArray(count).also { SecureRandom().nextBytes(it) }
}

/** Les octets d'un blob, lus à une position : le disque ou la mémoire. */
internal interface BlobBytes : Closeable {
    val length: Long
    fun readFully(position: Long, count: Int): ByteArray
}

internal class MemoryBlob(private val bytes: ByteArray) : BlobBytes {
    override val length: Long get() = bytes.size.toLong()
    override fun readFully(position: Long, count: Int): ByteArray = bytes.copyOfRange(position.toInt(), position.toInt() + count)
    override fun close() = Unit
}

internal class FileBlob(private val file: RandomAccessFile) : BlobBytes {
    override val length: Long get() = file.length()

    override fun readFully(position: Long, count: Int): ByteArray = ByteArray(count).also {
        file.seek(position)
        file.readFully(it)
    }

    override fun close() = file.close()
}

/**
 * **Le clair d'un blob, à n'importe quelle position, sans jamais l'écrire.** La construction vérifie TOUT le blob (forme des
 * secrets, condensat, HMAC, remplissage, taille annoncée) sur le descripteur qui servira ensuite : un blob altéré ne rend pas
 * un octet. CBC se déchiffre ensuite à partir de n'importe quel bloc, le bloc chiffré précédent étant son IV — ce qu'il faut
 * à un lecteur vidéo qui saute. Un seul fil à la fois ([Synchronized]).
 */
public class E2eeAttachmentReader internal constructor(private val blob: BlobBytes, secret: E2eeAttachmentSecret) : Closeable {
    private val key = secret.key

    /** La taille EXACTE du clair, sans le remplissage. */
    public val size: Long = secret.size

    init {
        verify(secret)
    }

    /** Copie au plus [count] octets du clair à partir de [position] ; rend le nombre lu, 0 à la fin. */
    @Synchronized
    public fun read(position: Long, into: ByteArray, offset: Int = 0, count: Int = into.size - offset): Int {
        require(position >= 0 && offset >= 0 && count >= 0 && count <= into.size - offset) { "read outside the buffer" }
        val wanted = minOf(count.toLong(), size - position).toInt()
        if (position >= size || wanted <= 0) return 0
        var done = 0
        while (done < wanted) {
            val at = position + done
            val firstBlock = at / E2eeAttachmentCipher.BLOCK_BYTES
            val skipped = (at % E2eeAttachmentCipher.BLOCK_BYTES).toInt()
            val portion = minOf(wanted - done, E2eeAttachmentCipher.CHUNK_BYTES - skipped)
            val blocks = (skipped + portion + E2eeAttachmentCipher.BLOCK_BYTES - 1) / E2eeAttachmentCipher.BLOCK_BYTES
            decrypt(firstBlock, blocks).copyInto(into, offset + done, skipped, skipped + portion)
            done += portion
        }
        return wanted
    }

    public fun readAll(): ByteArray {
        check(size <= Int.MAX_VALUE) { "too large to hold in memory" }
        return ByteArray(size.toInt()).also { read(0, it) }
    }

    @Synchronized
    override fun close() {
        blob.close()
        key.fill(0)
    }

    /** L'IV du premier bloc est l'en-tête du blob ; celui du bloc n est le bloc chiffré n−1, juste avant lui dans le blob. */
    private fun decrypt(firstBlock: Long, blocks: Int): ByteArray {
        val from = firstBlock * E2eeAttachmentCipher.BLOCK_BYTES
        val span = blob.readFully(from, E2eeAttachmentCipher.IV_BYTES + blocks * E2eeAttachmentCipher.BLOCK_BYTES)
        val iv = span.copyOfRange(0, E2eeAttachmentCipher.IV_BYTES)
        return E2eeAttachmentCipher.aes("AES/CBC/NoPadding", Cipher.DECRYPT_MODE, key, iv)
            .doFinal(span, E2eeAttachmentCipher.IV_BYTES, blocks * E2eeAttachmentCipher.BLOCK_BYTES)
    }

    /** Condensat d'abord, puis la forme, puis le HMAC : un blob tronqué que l'expéditeur n'a pas scellé échoue sur son condensat. */
    private fun verify(secret: E2eeAttachmentSecret) {
        val sealedDigest = secret.digest
        if (key.size != E2eeAttachmentCipher.KEY_BYTES || sealedDigest.size != E2eeAttachmentCipher.DIGEST_BYTES || size < 0) {
            refuse(E2eeAttachmentRefusal.MALFORMED)
        }
        val length = blob.length
        val authenticated = length - E2eeAttachmentCipher.MAC_BYTES
        val digest = MessageDigest.getInstance("SHA-256")
        val mac = E2eeAttachmentCipher.mac(key)
        var position = 0L
        while (position < length) {
            val chunk = blob.readFully(position, minOf(E2eeAttachmentCipher.CHUNK_BYTES.toLong(), length - position).toInt())
            digest.update(chunk)
            val covered = (authenticated - position).coerceIn(0, chunk.size.toLong()).toInt()
            mac.update(chunk, 0, covered)
            position += chunk.size
        }
        if (!MessageDigest.isEqual(digest.digest(), sealedDigest)) refuse(E2eeAttachmentRefusal.DIGEST_MISMATCH)
        val ciphertext = authenticated - E2eeAttachmentCipher.IV_BYTES
        if (ciphertext < E2eeAttachmentCipher.BLOCK_BYTES || ciphertext % E2eeAttachmentCipher.BLOCK_BYTES != 0L) refuse(E2eeAttachmentRefusal.MALFORMED)
        if (!MessageDigest.isEqual(mac.doFinal(), blob.readFully(authenticated, E2eeAttachmentCipher.MAC_BYTES))) {
            refuse(E2eeAttachmentRefusal.MAC_MISMATCH)
        }
        if (size > paddedLength(ciphertext)) refuse(E2eeAttachmentRefusal.SIZE_MISMATCH)
    }

    /** La longueur du clair complété : le remplissage PKCS7 est dans le dernier bloc, lu une fois le HMAC vérifié. */
    private fun paddedLength(ciphertext: Long): Long {
        val last = try {
            decrypt(ciphertext / E2eeAttachmentCipher.BLOCK_BYTES - 1, 1)
        } catch (_: GeneralSecurityException) {
            refuse(E2eeAttachmentRefusal.MALFORMED)
        }
        val filler = last.last().toInt()
        val wellFormed = filler in 1..E2eeAttachmentCipher.BLOCK_BYTES && last.takeLast(filler).all { it.toInt() == filler }
        if (!wellFormed) refuse(E2eeAttachmentRefusal.MALFORMED)
        return ciphertext - filler
    }

    private fun refuse(refusal: E2eeAttachmentRefusal): Nothing = throw E2eeAttachmentException(refusal)
}
