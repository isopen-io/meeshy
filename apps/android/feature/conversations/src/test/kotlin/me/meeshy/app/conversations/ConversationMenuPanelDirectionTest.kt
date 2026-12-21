package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConversationMenuPanelDirectionTest {

    @Test
    fun `descendre de la racine vers Plus puis vers un sous-menu glisse vers l'avant`() {
        assertThat(menuPanelSlideDirection(MenuPanel.ROOT, MenuPanel.MORE)).isEqualTo(1)
        assertThat(menuPanelSlideDirection(MenuPanel.MORE, MenuPanel.FAVORITE)).isEqualTo(1)
        assertThat(menuPanelSlideDirection(MenuPanel.MORE, MenuPanel.MOVE)).isEqualTo(1)
        assertThat(menuPanelSlideDirection(MenuPanel.MORE, MenuPanel.READING_MODE)).isEqualTo(1)
    }

    @Test
    fun `remonter vers Plus ou vers la racine glisse vers l'arriere`() {
        assertThat(menuPanelSlideDirection(MenuPanel.FAVORITE, MenuPanel.MORE)).isEqualTo(-1)
        assertThat(menuPanelSlideDirection(MenuPanel.READING_MODE, MenuPanel.MORE)).isEqualTo(-1)
        assertThat(menuPanelSlideDirection(MenuPanel.MORE, MenuPanel.ROOT)).isEqualTo(-1)
    }
}
