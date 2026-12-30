package me.meeshy.sdk.conversation

import me.meeshy.core.database.entity.MessageEntity
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.AttachmentRemovalDeltas
import me.meeshy.sdk.net.MeeshyApi

/**
 * **Un message parti ne laisse aucun fichier sur l'appareil** (#26863) : les images, vidéos, sons et documents de ses
 * pièces quittent les caches avec lui, débuts de téléchargement compris. Ne part que ce que l'écriture a retiré : une
 * pièce que la ligne porte encore garde ses fichiers. Un fichier qu'un autre message cite se retélécharge.
 */
internal class DepartedMessageFiles(
    private val updater: CachedMessageUpdater,
    private val files: DeletedAttachmentFilePurger,
) {
    /** Joue [change], puis efface les fichiers que les messages nommés ne portent plus, sous le compte qui l'a demandé. */
    suspend fun <T> after(messageIds: Collection<String>, change: suspend () -> T): T {
        val ticket = updater.ticket()
        val before = carriedBy(messageIds)
        val result = change()
        if (before.isEmpty()) return result
        val gone = before - carriedBy(messageIds)
        if (gone.isNotEmpty()) updater.commit(ticket) { files.purge(gone) }
        return result
    }

    private suspend fun carriedBy(messageIds: Collection<String>): Set<String> =
        messageIds.mapNotNull { updater.find(it) }.flatMapTo(HashSet()) { urlsOf(it) }

    companion object {
        fun urlsOf(message: ApiMessage): Set<String> = message.attachments.flatMapTo(HashSet()) { AttachmentRemovalDeltas.fileUrls(it) }

        /** Les adresses d'une ligne ; une charge illisible n'en nomme aucune. */
        fun urlsOf(row: MessageEntity): Set<String> =
            runCatching { urlsOf(MeeshyApi.json.decodeFromString<ApiMessage>(row.payload)) }.getOrDefault(emptySet())
    }
}
