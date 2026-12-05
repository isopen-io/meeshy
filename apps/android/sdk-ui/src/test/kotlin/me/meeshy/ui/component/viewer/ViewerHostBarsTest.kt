package me.meeshy.ui.component.viewer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ViewerHostBarsTest {

    @Test
    fun `sous Android 9 et 10, les barres de l'activite se peignent en noir sous la visionneuse`() {
        assertThat(ViewerHostBars.paintsHostBars(sdkInt = 28)).isTrue()
        assertThat(ViewerHostBars.paintsHostBars(sdkInt = 29)).isTrue()
    }

    @Test
    fun `a partir d'Android 11, la fenetre de la visionneuse couvre seule les barres`() {
        assertThat(ViewerHostBars.paintsHostBars(sdkInt = 30)).isFalse()
        assertThat(ViewerHostBars.paintsHostBars(sdkInt = 35)).isFalse()
    }
}
