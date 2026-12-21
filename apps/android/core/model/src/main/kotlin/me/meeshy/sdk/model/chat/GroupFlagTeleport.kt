package me.meeshy.sdk.model.chat

/**
 * Les drapeaux de langue d'une suite vivent sur son dernier membre traduisible (#24663). Quand ce porteur
 * change — un message arrive, ou sa traduction arrive —, les drapeaux ne glissent pas : ils s'effacent sur
 * l'ancien porteur et paraissent sur le nouveau, pendant que les rangées prennent leur place (#25181).
 *
 * Seul un porteur qui change sur des rangées DÉJÀ LÀ (ou sur le message qui arrive) est une téléportation :
 * une page d'historique apporte ses propres porteurs, un message retiré emporte le sien, et la liste sait
 * déjà jouer ces deux poses.
 */
public object GroupFlagTeleport {

    public fun <K> moves(
        previousRows: Set<K>,
        rows: Collection<K>,
        previousCarriers: Set<K>,
        carriers: Set<K>,
        arrival: K?,
    ): Boolean {
        val present = rows.toSet()
        val known = if (arrival == null) previousRows else previousRows + arrival
        if (present != known) return false
        val left = previousCarriers.any { it in present && it !in carriers }
        val joined = carriers.any { it !in previousCarriers }
        return left || joined
    }
}
