package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ComposerPanelHandleLawTest {
    @Test
    fun `l'étirement monte de 140 dp, plafonné, sans jamais rétrécir`() {
        assertThat(ComposerLibraryHandoff.expandedHeight(324f, 900f)).isEqualTo(464f)
        assertThat(ComposerLibraryHandoff.expandedHeight(324f, 500f)).isEqualTo(360f)
        assertThat(ComposerLibraryHandoff.expandedHeight(324f, 400f)).isEqualTo(324f)
    }

    @Test
    fun `la cascade retarde de 40 ms par rang et se tait en mouvement réduit`() {
        assertThat(ComposerTileCascade.delayMs(0, false)).isEqualTo(0)
        assertThat(ComposerTileCascade.delayMs(5, false)).isEqualTo(200)
        assertThat(ComposerTileCascade.delayMs(5, true)).isEqualTo(0)
    }
}
