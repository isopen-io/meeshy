package me.meeshy.app.contacts.circles

import me.meeshy.sdk.model.rail.RailSection

/**
 * Les sections de « Mes cercles » telles que le rail les lit (V3 de la planche des vues complexes), dans l'ordre de la
 * liste : les demandes de montée (reçues et envoyées), puis un niveau par section, du plus proche au plus lointain.
 * « Pour monter » n'existe pas encore sur Android : elle n'a pas de puce.
 */
internal object CirclesRail {
    /** La clé de la section des demandes de montée ; un niveau a pour clé son nom de fil (`RelationLevel.wire`). */
    const val RAISES: String = "raises"

    fun sections(state: CirclesUiState): List<RailSection<String>> =
        listOf(RailSection(RAISES, state.incomingRaises.size + state.outgoingRaises.size)) +
            state.sections.map { RailSection(it.level.wire, it.links.size) }
}
