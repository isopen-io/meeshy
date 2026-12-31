package me.meeshy.sdk.media

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.Response
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

/** Quand la suite d'un fichier peut se demander au serveur (#26837). Jumelle de `ProgressiveResumeLaw` (iOS). */
internal object MediaResumeLaw {
    /**
     * Le validateur qui permettra de demander la suite de [response] (`If-Range`), ou `null` si ses octets ne se
     * reprennent pas : `ETag` absent ou FAIBLE (il ne garantit pas les mêmes octets), serveur sans plages, corps recodé.
     */
    fun validator(response: Response): String? {
        val encoding = response.header("Content-Encoding")?.lowercase() ?: "identity"
        val servesRanges = response.code == PARTIAL_CONTENT || response.header("Accept-Ranges")?.lowercase()?.contains("bytes") == true
        return response.header("ETag")?.trim()?.takeIf { isStrong(it) && encoding == "identity" && servesRanges }
    }

    fun isStrong(etag: String): Boolean = etag.length > 2 && etag.startsWith('"') && etag.endsWith('"')

    /** Le premier octet d'une réponse partielle, ou `null` si elle ne le dit pas. */
    fun startOf(response: Response): Long? =
        response.header("Content-Range")?.trim()?.removePrefix("bytes ")?.substringBefore('-')?.trim()?.toLongOrNull()

    /**
     * [response] est-elle la suite de [resume] ? Elle commence où l'on s'était arrêté, et ni sa version ni sa taille ne
     * contredisent ce qu'on avait noté : deux versions d'un fichier ne se recollent jamais.
     */
    fun continues(response: Response, resume: ResumePoint): Boolean {
        val etag = response.header("ETag")?.trim()
        val total = response.header("Content-Range")?.substringAfterLast('/')?.trim()?.toLongOrNull()
        return startOf(response) == resume.offset &&
            (etag == null || etag == resume.validator) &&
            (total == null || resume.totalBytes == null || total == resume.totalBytes)
    }

    const val PARTIAL_CONTENT = 206
    const val RANGE_NOT_SATISFIABLE = 416
}

/** Où reprendre un fichier, et la version à laquelle son début appartient. */
class ResumePoint(val offset: Long, val validator: String, val totalBytes: Long?)

/** Le début d'UN fichier, et la note qui dit de quelle version il vient. À tenir par [PartialDownloads.exclusively]. */
class PartialDownload(val file: File, private val note: File) {

    /**
     * `null` s'il n'y a rien à reprendre. Un début déjà entier redemande son dernier octet : rien n'est rendu sans que
     * le serveur ait confirmé que le fichier existe encore.
     */
    fun resumePoint(): ResumePoint? {
        val received = file.length()
        if (received <= 0L || !note.isFile) return null
        val lines = try { note.readLines() } catch (_: IOException) { return null }
        val validator = lines.getOrNull(1)?.takeIf(MediaResumeLaw::isStrong) ?: return null
        val total = lines[0].toLongOrNull()?.takeIf { it > 0L }
        return ResumePoint(if (total == null) received else minOf(received, total - 1), validator, total)
    }

    /**
     * Repart d'un fichier vide. La note s'écrit en DERNIER : jamais un début sous le validateur d'une autre version. Sans
     * [validator], aucune note : ce qui descend ne se reprendra pas.
     */
    fun begin(validator: String?, totalBytes: Long?) {
        forget()
        file.parentFile?.mkdirs()
        if (!file.createNewFile()) throw IOException("Partial download already there")
        if (validator != null) note.writeText("${totalBytes ?: 0L}\n$validator")
    }

    fun forget() {
        note.delete()
        file.delete()
    }
}

/**
 * **L'étagère des téléchargements INTERROMPUS d'une catégorie** (#26837), jumelle de `PartialDownloadShelf` (iOS). Les
 * octets reçus avant une coupure, un arrêt ou la fermeture de l'app y restent sous la clé de leur média, sans date
 * limite ; la reprise ne demande que la suite. Une partie n'est jamais servie comme un fichier, et part avec le cache.
 */
class PartialDownloads(private val dir: File) {
    private val turns = ConcurrentHashMap<String, Mutex>()

    /** Un seul transfert écrit une clé à la fois : celui qu'on vient d'annuler finit de lâcher son fichier d'abord. */
    suspend fun <T> exclusively(key: String, block: suspend (PartialDownload) -> T): T =
        turns.computeIfAbsent(key) { Mutex() }.withLock { block(of(key)) }

    fun of(key: String): PartialDownload = PartialDownload(File(dir, key), File(dir, key + NOTE_SUFFIX))

    fun files(): List<File> = dir.listFiles { file -> file.isFile && !file.name.endsWith(NOTE_SUFFIX) }?.toList().orEmpty()

    /** Les parties qu'aucun transfert n'est en train de compléter : les seules qu'une éviction peut prendre. */
    fun idleFiles(): List<File> = files().filterNot { turns[it.name]?.isLocked == true }

    fun clear() {
        dir.listFiles()?.forEach { it.delete() }
    }

    companion object {
        private const val NOTE_SUFFIX = ".note"

        /** Les fichiers que pose un début, sous la clé de son média. */
        fun namesOf(key: String): List<String> = listOf(key, key + NOTE_SUFFIX)
    }
}
