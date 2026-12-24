package me.meeshy.sdk.composer

import java.io.File
import java.io.IOException
import java.security.MessageDigest
import kotlinx.serialization.Serializable

/** Une pièce copiée, et ce qui la ferait partir : sa conversation se verrouille, son message est supprimé. */
@Serializable
internal data class CopiedPiece(val attachmentId: String, val conversationId: String, val messageId: String)

/** Le carnet des copies gardées ; en production, un document chiffré. */
internal interface CopiedPieces {
    fun read(): List<CopiedPiece>

    fun write(pieces: List<CopiedPiece>)
}

/**
 * Les fichiers déjà copiés depuis l'onglet Meeshy, gardés pour ne pas les télécharger deux fois : bornée ([maxBytes]), la moins
 * servie part d'abord. Un nom de fichier est l'empreinte de la pièce, jamais une chaîne servie ; d'où elle vient ne s'écrit que
 * dans [pieces]. Une copie dont le carnet ne dit rien ne sert pas et s'efface : on ne saurait plus quand elle doit partir.
 */
internal class ComposerCopyShelf(
    private val root: File,
    private val pieces: CopiedPieces,
    private val maxBytes: Long = MAX_BYTES,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private var known: List<CopiedPiece>? = null

    @Synchronized
    fun kept(): List<CopiedPiece> = known ?: runCatching(pieces::read).getOrDefault(emptyList()).also {
        known = it
        sweepUnknown()
    }

    @Synchronized
    fun file(attachmentId: String): File? {
        if (kept().none { it.attachmentId == attachmentId }) return null
        return fileOf(attachmentId).takeIf { it.isFile && it.length() > 0 }?.also { it.setLastModified(now()) }
    }

    /** Garde une copie de [source]. Un disque plein ne fait pas échouer la jointure : la copie ne se garde pas, c'est tout. */
    @Synchronized
    fun keep(piece: CopiedPiece, source: File) {
        if (source.length() > maxBytes) return
        if (!record(kept().filterNot { it.attachmentId == piece.attachmentId } + piece)) return
        root.mkdirs()
        val target = fileOf(piece.attachmentId)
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
        val left = kept().filter { fileOf(it.attachmentId).isFile }
        if (left.size != kept().size) record(left)
    }

    fun remove(attachmentId: String) = forget { it.attachmentId == attachmentId }

    /** Les fichiers partent d'abord : interrompu, il ne reste qu'une ligne du carnet, jamais une copie. */
    @Synchronized
    fun forget(leaves: (CopiedPiece) -> Boolean) {
        val (gone, left) = kept().partition(leaves)
        if (gone.isEmpty()) return
        gone.forEach { fileOf(it.attachmentId).delete() }
        record(left)
    }

    @Synchronized
    fun clear() {
        root.deleteRecursively()
        record(emptyList())
    }

    private fun record(list: List<CopiedPiece>): Boolean = runCatching { pieces.write(list) }.isSuccess.also { if (it) known = list }

    private fun sweepUnknown() {
        val names = known.orEmpty().mapTo(mutableSetOf()) { nameOf(it.attachmentId) }
        root.listFiles().orEmpty().filterNot { it.name in names }.forEach(File::delete)
    }

    private fun prune() {
        var total = 0L
        root.listFiles().orEmpty().sortedByDescending(File::lastModified).forEach { file ->
            total += file.length()
            if (total > maxBytes) file.delete()
        }
    }

    private fun fileOf(attachmentId: String): File = File(root, nameOf(attachmentId))

    private fun nameOf(attachmentId: String): String =
        MessageDigest.getInstance("SHA-256").digest(attachmentId.toByteArray()).joinToString("") { "%02x".format(it) }

    private companion object {
        const val MAX_BYTES = 200L * 1024 * 1024
        const val PART = ".part"
    }
}
