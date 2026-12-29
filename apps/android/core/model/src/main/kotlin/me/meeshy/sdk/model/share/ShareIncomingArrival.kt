package me.meeshy.sdk.model.share

/**
 * **Les pièces d'une autre app se montrent avant leur copie** (#26812) : la bande naît des adresses reçues, puis chaque copie
 * prête rejoint sa place par sa clé. Pur : l'écran et le moteur de la feuille n'en sont que des projections.
 */

/** Combien des pièces encore montrées sont prêtes à partir. */
data class SharePreparation(val ready: Int, val total: Int) {
    val isComplete: Boolean get() = ready >= total

    companion object {
        /** Rien à attendre : un texte, une carte, des copies déjà faites. */
        val NONE: SharePreparation = SharePreparation(ready = 0, total = 0)

        /** La part copiée, au pour cent entier ; `null` quand la source n'annonce pas sa taille. */
        fun copiedPart(copied: Long, announced: Long): Float? =
            if (announced <= 0L) null else (copied * 100L / announced).coerceIn(0L, 100L) / 100f
    }
}

/**
 * La bande suit les pièces [arrived] : chacune garde la place que l'utilisateur lui a donnée, ce qu'il a retiré ne revient
 * pas, et ce qui n'arrive plus (copie en échec) s'en va — fût-ce la dernière.
 */
fun ShareSubject.Incoming.following(arrived: List<ShareMedia>): ShareSubject.Incoming {
    val byId = arrived.associateBy { it.id }
    return copy(media = media.mapNotNull { byId[it.id] })
}

/** [preparing] : les clés des pièces dont la copie n'est pas finie. */
fun ShareSubject.Incoming.preparation(preparing: Set<String>): SharePreparation =
    SharePreparation(ready = media.count { it.id !in preparing }, total = media.size)
