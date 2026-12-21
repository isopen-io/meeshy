package me.meeshy.sdk.model.sync

/**
 * Ce qu'une page de la fenêtre récente peut dire SUPPRIMÉ par son absence (#18915, #19046, #22313) — règle pure.
 *
 * La passerelle ordonne `(createdAt desc, id desc)` et coupe à sa limite (`messages-list.ts`). Une ligne détenue que la
 * page ne sert pas n'est partie que si elle se classe AU-DESSUS de cette coupe, et seulement si elle était détenue AVANT
 * la requête : la page a été construite avant toute ligne écrite pendant son vol.
 *
 * Sous la coupe, et sur une page vide qui n'en a pas, une absence ne prouve RIEN (#22313) : la passerelle cesse de SERVIR
 * des messages vivants dès que le plancher d'historique du lecteur avance (`historyVisibleFrom` posé par un administrateur
 * de la conversation, une rétrogradation, un rôle de plateforme perdu, `canViewHistory` retiré), et ce plancher borne aussi
 * le compte de la page et toute lecture avant elle. Ne plus servir n'est pas supprimer, et le coffre est la seule copie du
 * clair d'un message scellé : seule une preuve POSITIVE de suppression servie par la passerelle pourra prendre ces lignes
 * (#19423).
 */
object RecentWindowPrune {

    /** Une ligne serveur détenue : sa clé primaire, son id serveur une fois connu, son instant serveur. */
    data class Held(val id: String, val serverId: String?, val createdAt: Long)

    /** Un message servi : son id, l'id client qu'il renvoie, son instant serveur (`null` : illisible). */
    data class Served(val id: String, val clientMessageId: String?, val createdAt: Long?)

    /**
     * Les clés des lignes de [held] que la page déclare parties :
     * - seulement celles détenues AVANT la requête ([heldBefore], par identité — F3) : une ligne écrite pendant le vol
     *   (socket, accusé de mon envoi, rejeu de la file) est inconnue de la page quel que soit son instant, une ligne datée en
     *   avance comprise — aucune comparaison d'horloges ;
     * - seulement celles classées AU-DESSUS de la coupe dans l'ordre TOTAL de la passerelle (F2) : une ligne de la même
     *   milliseconde que la plus ancienne servie, d'id inférieur, peut être celle que la limite a coupée — vivante ; son
     *   rang est son id serveur, jamais la clé locale d'une bulle réconciliée ;
     * - jamais une ligne que la page sert, sous aucune de ses clés (id, id serveur, `cid_`) ;
     * - aucune si un instant servi est illisible : il ne prouverait rien de la coupe (fail-closed) ;
     * - aucune sous la coupe, quoi que la page dise de l'historique derrière elle, et aucune sur une page vide : ne plus
     *   être servie n'est pas être supprimée (#22313).
     */
    fun gone(held: List<Held>, heldBefore: Set<String>, page: List<Served>): List<String> {
        val instants = page.map { it.createdAt ?: return emptyList() }
        val served = page.flatMapTo(HashSet()) { listOfNotNull(it.id, it.clientMessageId) }
        val cut = page.zip(instants).minWithOrNull(compareBy<Pair<Served, Long>>({ it.second }, { it.first.id }))
            ?: return emptyList()
        return held
            .filter { row -> row.id in heldBefore && row.id !in served && row.serverId !in served && ranksAbove(row, cut) }
            .map { it.id }
    }

    private fun ranksAbove(row: Held, cut: Pair<Served, Long>): Boolean {
        val (oldest, at) = cut
        return row.createdAt > at || (row.createdAt == at && (row.serverId ?: row.id) > oldest.id)
    }
}
