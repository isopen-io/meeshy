package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.composer.ComposerPanelDetents
import org.junit.Test

/** Ce que la Galerie lit de la hauteur posée : sa bande paraît dès le panneau agrandi (iOS `panelDetent >= .large`). */
class ComposerPanelSizeStateTest {

    private fun detents(hostDp: Float) =
        ComposerPanelDetents.forComposer(restingDp = 300f, hostDp = hostDp, chromeDp = 80f, safeTopDp = 24f, offersWhole = true)

    @Test
    fun `ouvert a la hauteur du clavier, le panneau n'est pas agrandi`() {
        val size = ComposerPanelSizeState()
        assertThat(size.isLarge).isFalse()

        size.measured(detents(hostDp = 890f))

        assertThat(size.isLarge).isFalse()
    }

    /** Chaque pas arrête le précédent : il lui faut sa propre tâche, comme dans l'écran. */
    @Test
    fun `agrandi, puis toute la fenetre, puis rendu, il suit`() = runTest {
        val size = ComposerPanelSizeState().apply { measured(detents(hostDp = 890f)) }

        launch { size.growToLarge(spec = null) }.join()
        assertThat(size.isLarge).isTrue()
        launch { size.step(up = true, spec = null) }.join()
        assertThat(size.isWhole).isTrue()
        assertThat(size.isLarge).isTrue()

        repeat(3) { launch { size.step(up = false, spec = null) }.join() }
        assertThat(size.isLarge).isFalse()
    }

    @Test
    fun `une fenetre trop courte n'a pas de grande hauteur au repos`() {
        val size = ComposerPanelSizeState().apply { measured(detents(hostDp = 420f)) }

        assertThat(size.isLarge).isFalse()
    }
}
