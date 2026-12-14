package me.meeshy.ui.component.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Les onglets du tiroir du (+) (#21965, iOS `ComposerDrawerTabs`, #22111) : chacun servi seulement si sa porte est câblée. */
class ComposerDrawerTabsTest {

    private val plus = listOf(AttachmentTile(AttachmentTileKind.File, "45B7D1"))

    @Test
    fun `Récents, Emoji et Plus dans l'ordre d'iOS quand chacun a sa porte`() {
        assertThat(ComposerDrawerTabs.tabs(recentMedia = true, emoji = true, plusTiles = plus))
            .containsExactly(ComposerDrawerTab.Recents, ComposerDrawerTab.Emoji, ComposerDrawerTab.Plus).inOrder()
    }

    @Test
    fun `un onglet sans porte n'existe pas`() {
        assertThat(ComposerDrawerTabs.tabs(recentMedia = false, emoji = true, plusTiles = plus))
            .containsExactly(ComposerDrawerTab.Emoji, ComposerDrawerTab.Plus).inOrder()
        assertThat(ComposerDrawerTabs.tabs(recentMedia = true, emoji = false, plusTiles = emptyList()))
            .containsExactly(ComposerDrawerTab.Recents)
        assertThat(ComposerDrawerTabs.tabs(recentMedia = false, emoji = false, plusTiles = emptyList())).isEmpty()
    }

    @Test
    fun `le tiroir s'ouvre sur son premier onglet servi, et un onglet disparu y ramène`() {
        val tabs = listOf(ComposerDrawerTab.Emoji, ComposerDrawerTab.Plus)

        assertThat(ComposerDrawerTabs.selected(remembered = null, tabs = tabs)).isEqualTo(ComposerDrawerTab.Emoji)
        assertThat(ComposerDrawerTabs.selected(remembered = ComposerDrawerTab.Plus, tabs = tabs)).isEqualTo(ComposerDrawerTab.Plus)
        assertThat(ComposerDrawerTabs.selected(remembered = ComposerDrawerTab.Recents, tabs = tabs)).isEqualTo(ComposerDrawerTab.Emoji)
        assertThat(ComposerDrawerTabs.selected(remembered = null, tabs = emptyList())).isNull()
    }

    @Test
    fun `le (+) porte le nombre de pièces jointes, jamais négatif (#22110)`() {
        assertThat(ComposerPlusBadge.count(pending = 0)).isEqualTo(0)
        assertThat(ComposerPlusBadge.count(pending = 3)).isEqualTo(3)
        assertThat(ComposerPlusBadge.count(pending = -1)).isEqualTo(0)
    }
}
