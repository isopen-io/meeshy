package me.meeshy.sdk.model.search

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class SearchResultsPanelTest {

    private fun panel(failed: Boolean = false, searching: Boolean = false, hasResults: Boolean = false, showsEmpty: Boolean = false) =
        SearchResultsPanel.of(failed = failed, isSearching = searching, hasResults = hasResults, showsEmpty = showsEmpty)

    @Test
    fun `un echec l emporte sur tout le reste`() {
        assertThat(panel(failed = true, searching = true, hasResults = true)).isEqualTo(SearchResultsPanel.Failed)
    }

    @Test
    fun `une recherche sans resultat encore montre l attente`() {
        assertThat(panel(searching = true)).isEqualTo(SearchResultsPanel.Searching)
    }

    @Test
    fun `une recherche qui a deja des resultats garde la liste`() {
        assertThat(panel(searching = true, hasResults = true)).isEqualTo(SearchResultsPanel.Results)
    }

    @Test
    fun `aucun resultat se dit`() {
        assertThat(panel(showsEmpty = true)).isEqualTo(SearchResultsPanel.Empty)
    }

    @Test
    fun `sinon la liste`() {
        assertThat(panel(hasResults = true)).isEqualTo(SearchResultsPanel.Results)
    }
}
