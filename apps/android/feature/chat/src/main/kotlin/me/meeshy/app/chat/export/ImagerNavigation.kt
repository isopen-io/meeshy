package me.meeshy.app.chat.export

import me.meeshy.sdk.model.imagine.ImagerFacet
import me.meeshy.sdk.model.imagine.ImagerFacets
import me.meeshy.sdk.model.imagine.ImagerFacts
import me.meeshy.sdk.model.imagine.ImagerSection

/** La facette demandée et la dernière de chaque section : revenir dans une section rend le réglage qu'on y avait quitté. */
data class ImagerNavigation(
    private val asked: ImagerFacet = ImagerFacets.FIRST,
    private val remembered: Map<ImagerSection, ImagerFacet> = emptyMap(),
) {
    fun shown(facts: ImagerFacts): ImagerFacet = ImagerFacets.settled(asked, facts)

    fun opened(facet: ImagerFacet): ImagerNavigation = ImagerNavigation(facet, remembered + (facet.section to facet))

    fun entered(section: ImagerSection, facts: ImagerFacts): ImagerNavigation {
        val offered = ImagerFacets.sections(facts).firstOrNull { it.section == section }?.facets.orEmpty()
        return opened(remembered[section]?.takeIf { it in offered } ?: offered.firstOrNull() ?: ImagerFacets.FIRST)
    }
}
