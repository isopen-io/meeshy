package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La recherche des onglets du panneau d'ajout (#26246), miroir de `ComposerPanelSearchTests` et de `ComposerContactQuery` (iOS). */
class ComposerPanelSearchTest {

    private fun found(query: String, vararg texts: String?) =
        ComposerPanelQuery(query).matches(ComposerPanelQuery.haystack(*texts))

    private fun outcome(isSearching: Boolean = true, inFilter: Int = 0, isReading: Boolean = false, inTab: Int = 0) =
        ComposerPanelSearchOutcome.of(isSearching, inFilter, isReading) { inTab }

    @Test
    fun `ni l'accent ni la casse ne comptent, et chaque mot tapé doit se retrouver`() {
        assertThat(found("eMi dup", "Émilie Dupont", null)).isTrue()
        assertThat(found("eMi dup", "Émilie", "dupont@exemple.fr")).isTrue()
        assertThat(found("eMi dup", "Émilie Martin", null)).isFalse()
    }

    @Test
    fun `une largeur de caractère différente ne cache rien`() {
        assertThat(found("ａｗａ", "Awa")).isTrue()
    }

    @Test
    fun `un texte vide ou blanc garde tout le monde`() {
        assertThat(ComposerPanelQuery("  ").isEmpty).isTrue()
        assertThat(found("  ", null)).isTrue()
    }

    @Test
    fun `sans recherche, ou trouvé dans le filtre, c'est la liste`() {
        assertThat(outcome(isSearching = false, inTab = 4)).isEqualTo(ComposerPanelSearchOutcome.LIST)
        assertThat(outcome(inFilter = 1, inTab = 4)).isEqualTo(ComposerPanelSearchOutcome.LIST)
    }

    @Test
    fun `trouvé seulement ailleurs dans l'onglet, on propose d'y chercher, même pendant une lecture`() {
        assertThat(outcome(inTab = 4)).isEqualTo(ComposerPanelSearchOutcome.ELSEWHERE)
        assertThat(outcome(inTab = 4, isReading = true)).isEqualTo(ComposerPanelSearchOutcome.ELSEWHERE)
    }

    @Test
    fun `rien nulle part ne se dit qu'une fois toutes les lectures finies`() {
        assertThat(outcome(isReading = true)).isEqualTo(ComposerPanelSearchOutcome.READING)
        assertThat(outcome()).isEqualTo(ComposerPanelSearchOutcome.NOTHING)
    }
}
