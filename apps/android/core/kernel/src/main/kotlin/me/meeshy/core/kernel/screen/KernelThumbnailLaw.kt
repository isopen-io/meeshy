package me.meeshy.core.kernel.screen

import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.core.kernel.vault.KernelLibraryState

/**
 * Les vignettes DÉCHIFFRÉES qui quittent la mémoire (#24443) : celles d'un dossier refermé, et celles d'un élément
 * que la liste de son dossier ne porte plus (retiré ici ou ailleurs). Les autres restent — retirer une photo ne fait
 * pas redéchiffrer toute la grille. Un dossier en cours de relecture garde les siennes jusqu'à la liste finie.
 *
 * La loi est rejouée à chaque page publiée pendant une liste : elle ne lit les identifiants que des dossiers qui
 * tiennent une vignette, sont lisibles et ont fini leur liste — et rien quand rien n'est tenu.
 */
public object KernelThumbnailLaw {

    public fun evicted(held: Map<String, KernelCategory>, readable: Set<KernelCategory>, library: KernelLibraryState): Set<String> {
        if (held.isEmpty()) return emptySet()
        val settled = held.values.filterTo(HashSet()) { it in readable && it !in library.listing }
        val listed = settled.associateWith { category -> library.entries[category].orEmpty().mapTo(HashSet(), KernelEntry::id) }
        return held.filter { (id, category) -> category !in readable || (category in listed && id !in listed.getValue(category)) }.keys
    }
}
