package me.meeshy.app.kernel

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.keep.KernelKeepAddress
import me.meeshy.core.kernel.keep.KernelKeepIncoming
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepRequest

/** Ce que la lecture d'un média rend : ses octets EN MÉMOIRE, ou pourquoi la garde ne part pas. */
sealed interface KernelKeepFetch {
    class Read(val bytes: ByteArray) : KernelKeepFetch

    data class Refused(val reason: KernelKeepRefusal) : KernelKeepFetch
}

/** Lit le média qu'un hôte montre en clair, en mémoire seulement : rien de lui ne touche le disque avant le chiffrement. */
fun interface KernelKeepFetching {
    suspend fun fetch(request: KernelKeepRequest): KernelKeepFetch
}

/**
 * La lecture BORNÉE (#24445) : une taille annoncée au-delà de ce que la garde tient en mémoire est refusée avant le
 * premier octet, une taille tue l'est dès que le flux la dépasse. Une taille annoncée et tenue se lit d'un bloc, sans
 * copie ; un flux qui s'arrête avant elle est un média COUPÉ, refusé plutôt que gardé à moitié. [refusal] est la borne de
 * la garde ([KernelKeepIncoming.refusal]) — un témoin la resserre pour ne pas lire cent mégaoctets.
 */
object KernelKeepReader {
    private const val CHUNK = 64 * 1024

    fun read(
        input: InputStream,
        declaredLength: Long?,
        refusal: (Long?) -> KernelKeepRefusal? = KernelKeepIncoming::refusal,
    ): KernelKeepFetch {
        refusal(declaredLength)?.let { return KernelKeepFetch.Refused(it) }
        return if (declaredLength != null && declaredLength >= 0) exactly(input, declaredLength.toInt(), refusal) else growing(input, refusal)
    }

    private fun exactly(input: InputStream, length: Int, refusal: (Long?) -> KernelKeepRefusal?): KernelKeepFetch {
        val bytes = ByteArray(length)
        var filled = 0
        while (filled < length) {
            val read = input.read(bytes, filled, length - filled)
            if (read < 0) return KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
            filled += read
        }
        val next = input.read()
        if (next < 0) return KernelKeepFetch.Read(bytes)
        val longer = ByteArrayOutputStream(length + CHUNK)
        longer.write(bytes, 0, length)
        longer.write(next)
        return growing(input, refusal, longer, length + 1L)
    }

    /** Une taille tue, ou un flux plus long que l'annonce : borné bloc par bloc. */
    private fun growing(
        input: InputStream,
        refusal: (Long?) -> KernelKeepRefusal?,
        out: ByteArrayOutputStream = ByteArrayOutputStream(),
        already: Long = 0L,
    ): KernelKeepFetch {
        refusal(already)?.let { return KernelKeepFetch.Refused(it) }
        val buffer = ByteArray(CHUNK)
        var total = already
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            total += read
            refusal(total)?.let { return KernelKeepFetch.Refused(it) }
            out.write(buffer, 0, read)
        }
        return KernelKeepFetch.Read(out.toByteArray())
    }
}

/**
 * Le média par le réseau, comme « Enregistrer » le télécharge (`GalleryMediaSaver`) mais sans fichier : aucun cache HTTP,
 * aucune adresse autre que HTTPS ou HTTP. Une réponse en échec ou une coupure se disent « illisible ».
 */
class KernelKeepHttpFetcher @Inject constructor() : KernelKeepFetching {
    override suspend fun fetch(request: KernelKeepRequest): KernelKeepFetch = withContext(Dispatchers.IO) {
        if (!KernelKeepAddress.isFetchable(request.url)) return@withContext KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
        try {
            val connection = URL(request.url.trim()).openConnection() as HttpURLConnection
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = TIMEOUT_MS
            connection.useCaches = false
            try {
                if (connection.responseCode !in SUCCESS) return@withContext KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
                connection.inputStream.use { KernelKeepReader.read(it, connection.contentLengthLong.takeIf { length -> length >= 0 }) }
            } finally {
                connection.disconnect()
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: IOException) {
            KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
        } catch (_: IllegalArgumentException) {
            KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE)
        }
    }

    private companion object {
        const val TIMEOUT_MS = 30_000
        val SUCCESS = 200..299
    }
}
