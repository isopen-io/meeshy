import Foundation
import Combine
import UIKit
import MeeshySDK
import MeeshyUI
import os

// Extrait de `ConversationViewModel.swift` (#4942, D-MAINT-01), qui portait
// 4 832 lignes — quatre fois le plafond DUR de 1 200 de la directive
// 2026-09-02, que `FileSizeBudgetGuardTests` mesure et qui interdit d'AJOUTER
// à un fichier hors budget. Un chantier de fluidité qui doit toucher le
// chargement, l'envoi et l'observation du magasin ne pouvait pas commencer
// avant : on extrait d'abord, on ajoute ensuite. Le découpage suit une
// RESPONSABILITÉ, jamais une tranche de lignes, et ne change AUCUN
// comportement — les corps sont déplacés à l'identique.
//
// `private` est de portée FICHIER en Swift : les membres de l'hôte que cette
// extension consomme se sont élargis en interne par la découpe, pas par un
// choix de visibilité. Les propriétés STOCKÉES restent chez l'hôte — une
// extension ne peut pas en déclarer.
//
// Responsabilité tenue ici : la RECHERCHE dans la conversation, déléguée à
// `ConversationSearchHandler` et remise en miroir sur les `@Published` que les
// vues observent encore pendant la migration vers les handlers.

extension ConversationViewModel {

    // MARK: - Search Messages (delegated to ConversationSearchHandler)

    /// First-page search. Delegates to `searchHandler`, then mirrors the
    /// store-side state back onto the legacy `@Published` so the views
    /// keep observing the ViewModel directly during the incremental
    /// split.
    func searchMessages(query: String) async {
        isSearching = query.trimmingCharacters(in: .whitespacesAndNewlines).count >= 2
        await searchHandler.searchMessages(query: query)
        await mirrorSearch()
    }

    /// La suite des résultats, demandée par le défilement du fil filtré ou par « Chercher plus loin » (#26913).
    func loadMoreSearchResults() async {
        guard let query = currentSearchQuery, searchHasMore, !isSearching else { return }
        isSearching = true
        await searchHandler.loadMoreSearchResults(query: query)
        await mirrorSearch()
    }

    /// Les `@Published` que les vues observent, puis le fil réduit aux seuls messages trouvés.
    private func mirrorSearch() async {
        publishSearchState()
        await searchHandler.applyFilterWindow(to: messageStore)
    }

    func publishSearchState() {
        searchResults = stateStore.searchResults
        currentSearchQuery = stateStore.currentSearchQuery
        searchHasMore = stateStore.searchHasMore
        isSearching = stateStore.isSearching
    }

    /// Exits in-conversation search: restores the full conversation window and
    /// clears the search state. Called when the user closes / clears the search.
    func endSearch() async {
        searchHandler.clear()
        await mirrorSearch()
    }
}
