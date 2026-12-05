package me.meeshy.sdk.model.search

/** L'état unique que rend le panneau des résultats de recherche d'une conversation, dans l'ordre de priorité. */
enum class SearchResultsPanel {
    Failed,
    Searching,
    Empty,
    Results,
    ;

    companion object {
        fun of(failed: Boolean, isSearching: Boolean, hasResults: Boolean, showsEmpty: Boolean): SearchResultsPanel = when {
            failed -> Failed
            isSearching && !hasResults -> Searching
            showsEmpty -> Empty
            else -> Results
        }
    }
}
