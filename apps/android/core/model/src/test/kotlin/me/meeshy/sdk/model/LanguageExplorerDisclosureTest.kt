package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La traduction choisie se déplie SOUS la rangée touchée (#21523, R3), et l'aperçu de cette rangée ne la redit pas (R6). */
class LanguageExplorerDisclosureTest {

    @Test
    fun `la rangee choisie deplie le texte servi et cache son apercu`() {
        val shown = LanguageExplorerDisclosure.of(rowCode = "en", rowIsSelected = true, servedCode = "en")
        assertThat(shown.unfolds).isTrue()
        assertThat(shown.showsPreview).isFalse()
    }

    @Test
    fun `une autre rangee garde son apercu et ne deplie rien`() {
        val other = LanguageExplorerDisclosure.of(rowCode = "es", rowIsSelected = false, servedCode = "en")
        assertThat(other.unfolds).isFalse()
        assertThat(other.showsPreview).isTrue()
    }

    @Test
    fun `une rangee marquee mais dont le texte servi est d'une autre langue ne deplie pas un texte etranger`() {
        val stale = LanguageExplorerDisclosure.of(rowCode = "en", rowIsSelected = true, servedCode = "de")
        assertThat(stale.unfolds).isFalse()
        assertThat(stale.showsPreview).isTrue()
    }

    @Test
    fun `sans texte servi, la rangee choisie garde son apercu`() {
        val empty = LanguageExplorerDisclosure.of(rowCode = "en", rowIsSelected = true, servedCode = null)
        assertThat(empty.unfolds).isFalse()
        assertThat(empty.showsPreview).isTrue()
    }

    @Test
    fun `les codes se comparent sans tenir compte de la casse`() {
        assertThat(LanguageExplorerDisclosure.of(rowCode = "EN", rowIsSelected = true, servedCode = "en").unfolds).isTrue()
    }
}
