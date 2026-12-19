package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.sdk.model.composer.PendingComposerLaunch
import org.junit.Test

class PendingComposerLaunchStoreTest {

    private class Clock(var now: Long = 1_000L)

    private fun store(clock: Clock = Clock()) = PendingComposerLaunchStore { clock.now }

    @Test
    fun `la conversation prend une fois ce que la vue Amis a demande`() {
        val store = store()
        store.post("conv-1", ComposerLaunch.Camera)

        assertThat(store.take("conv-1")).isEqualTo(ComposerLaunch.Camera)
        assertThat(store.take("conv-1")).isNull()
    }

    @Test
    fun `une autre conversation ne prend pas la demande, qui reste pour la sienne`() {
        val store = store()
        store.post("conv-1", ComposerLaunch.Attachments)

        assertThat(store.take("conv-2")).isNull()
        assertThat(store.take("conv-1")).isEqualTo(ComposerLaunch.Attachments)
    }

    @Test
    fun `la derniere demande remplace la precedente`() {
        val store = store()
        store.post("conv-1", ComposerLaunch.Camera)
        store.post("conv-2", ComposerLaunch.Attachments)

        assertThat(store.take("conv-1")).isNull()
        assertThat(store.take("conv-2")).isEqualTo(ComposerLaunch.Attachments)
    }

    @Test
    fun `une demande oubliee au-dela de la fenetre ne lance plus rien`() {
        val clock = Clock()
        val store = store(clock)
        store.post("conv-1", ComposerLaunch.Camera)
        clock.now += PendingComposerLaunch.WINDOW_MILLIS + 1

        assertThat(store.take("conv-1")).isNull()
    }

    @Test
    fun `une conversation sans identifiant ne pose rien`() {
        val store = store()
        store.post(" ", ComposerLaunch.Camera)

        assertThat(store.take(" ")).isNull()
    }
}
