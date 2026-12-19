package me.meeshy.ui.component.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Les neuf onglets du panneau d'ajout du (+) (#24434, iOS `ComposerDrawerTab`, décision 21 de
 * `docs/product/panneau-d-ajout-vue-finale.md`) : Récents · Galerie · Meeshy · Stickers · Sondage · Position · Contact ·
 * Emoji · My Kernel, dans l'ordre de la planche. Ni caméra ni vocal : ils gardent leur seul chemin (loi 2).
 */
class ComposerPanelTabsTest {

    @Test
    fun `les neuf onglets suivent l'ordre de la planche et d'iOS`() {
        assertThat(ComposerPanelTab.entries).containsExactly(
            ComposerPanelTab.Recents,
            ComposerPanelTab.Gallery,
            ComposerPanelTab.Meeshy,
            ComposerPanelTab.Stickers,
            ComposerPanelTab.Poll,
            ComposerPanelTab.Location,
            ComposerPanelTab.Contact,
            ComposerPanelTab.Emoji,
            ComposerPanelTab.Kernel,
        ).inOrder()
    }
}
