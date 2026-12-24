package me.meeshy.sdk.composer

import java.io.File
import java.io.IOException
import java.security.MessageDigest

/**
 * Les fichiers déjà copiés depuis l'onglet Meeshy, gardés pour ne pas les télécharger deux fois : bornée ([maxBytes]), la moins
 * servie part d'abord. Un nom de fichier est l'empreinte de la pièce, jamais une chaîne servie.
 */
internal class ComposerCopyShelf(
    private val root: File,
    private val maxBytes: Long = MAX_BYTES,
    private val now: () -> Long = System::currentTimeMillis,
) {
    @Synchronized
    fun file(attachmentId: String): File? =
        fileOf(attachmentId).takeIf { it.isFile && it.length() > 0 }?.also { it.setLastModified(now()) }

    /** Garde une copie de [source]. Un disque plein ne fait pas échouer la jointure : la copie ne se garde pas, c'est tout. */
    @Synchronized
    fun keep(attachmentId: String, source: File) {
        if (source.length() > maxBytes) return
        root.mkdirs()
        val target = fileOf(attachmentId)
        val part = File(root, target.name + PART)
        try {
            source.copyTo(part, overwrite = true)
            if (part.renameTo(target)) target.setLastModified(now())
        } catch (_: IOException) {
            target.delete()
        } finally {
            part.delete()
        }
        prune()
    }

    @Synchronized
    fun remove(attachmentId: String) {
        fileOf(attachmentId).delete()
    }

    @Synchronized
    fun clear() {
        root.deleteRecursively()
    }

    private fun prune() {
        var total = 0L
        root.listFiles().orEmpty().sortedByDescending(File::lastModified).forEach { file ->
            total += file.length()
            if (total > maxBytes) file.delete()
        }
    }

    private fun fileOf(attachmentId: String): File = File(
        root,
        MessageDigest.getInstance("SHA-256").digest(attachmentId.toByteArray()).joinToString("") { "%02x".format(it) },
    )

    private companion object {
        const val MAX_BYTES = 200L * 1024 * 1024
        const val PART = ".part"
    }
}
