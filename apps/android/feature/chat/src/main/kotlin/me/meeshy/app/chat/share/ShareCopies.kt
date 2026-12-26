package me.meeshy.app.chat.share

import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem

/** À qui sont les copies que montre la feuille d'envoi (#24442). Chacune s'emprunte, puis se rend une fois : seul son propriétaire l'efface. */
interface ShareCopies {
    fun lend(item: MediaUploadItem)

    fun giveBack(item: MediaUploadItem)

    /** Personne d'autre ne les lit : la feuille les garde jusqu'à sa fin, et les efface. */
    object Owned : ShareCopies {
        override fun lend(item: MediaUploadItem) = Unit

        override fun giveBack(item: MediaUploadItem) = MediaIntake.release(item)
    }
}

/** Les copies que la feuille montre, empruntées à [ShareCopies] et jamais rendues pendant qu'un envoi les lit. */
internal class ShownCopies {
    var items: List<MediaUploadItem> = emptyList()
        private set
    private var owner: ShareCopies = ShareCopies.Owned
    private var readers = 0
    private val waiting = mutableListOf<Pair<ShareCopies, MediaUploadItem>>()

    /** Montre [next], empruntées à [from] ; ce qui n'y est plus est rendu. */
    fun show(next: List<MediaUploadItem>, from: ShareCopies) {
        val lender = owner
        val before = items
        val held = if (lender === from) before else emptyList()
        next.filterNot { it in held }.forEach(from::lend)
        owner = from
        items = next
        before.filterNot { it in held && it in next }.forEach { giveBack(lender, it) }
    }

    fun returnAll() = show(emptyList(), owner)

    /** La feuille se ferme : les copies d'un autre lui reviennent ; les siennes attendent la fin de l'hôte (une rotation la remontre). */
    fun returnBorrowed() {
        if (owner !== ShareCopies.Owned) returnAll()
    }

    /** Un envoi commence à lire : rien ne se rend avant la fin du dernier ([stopReading]). */
    fun startReading() {
        readers += 1
    }

    fun stopReading() {
        readers -= 1
        if (readers > 0) return
        val over = waiting.toList()
        waiting.clear()
        over.forEach { (lender, item) -> lender.giveBack(item) }
    }

    private fun giveBack(lender: ShareCopies, item: MediaUploadItem) {
        if (readers > 0) waiting += lender to item else lender.giveBack(item)
    }
}
