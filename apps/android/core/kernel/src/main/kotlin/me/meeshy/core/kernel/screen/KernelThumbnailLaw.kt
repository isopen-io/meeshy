package me.meeshy.core.kernel.screen

import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelLibraryState

/**
 * Les vignettes DÉCHIFFRÉES qui quittent la mémoire (#24443) : celles d'un dossier refermé, et celles d'un élément
 * que la liste de son dossier ne porte plus (retiré ici ou ailleurs). Les autres restent — retirer une photo ne fait
 * pas redéchiffrer toute la grille. Un dossier en cours de relecture garde les siennes jusqu'à la liste finie.
 */
public object KernelThumbnailLaw {

    /** Ce que la bibliothèque liste : les identifiants par dossier, et les dossiers dont la lecture n'est pas finie. */
    public data class Listing(val ids: Map<KernelCategory, Set<String>>, val listing: Set<KernelCategory>) {
        public companion object {
            public fun of(library: KernelLibraryState): Listing =
                Listing(ids = library.entries.mapValues { (_, entries) -> entries.mapTo(HashSet()) { it.id } }, listing = library.listing)
        }
    }

    public fun evicted(held: Map<String, KernelCategory>, readable: Set<KernelCategory>, listed: Listing): Set<String> =
        held.filter { (id, category) ->
            category !in readable || (category !in listed.listing && id !in listed.ids[category].orEmpty())
        }.keys
}
