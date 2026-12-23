package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import org.junit.Test

private fun scroll(keyboardOpen: Boolean, dismissed: MutableList<Int> = mutableListOf()) = ThreadChromeScroll().apply {
    this.keyboardOpen = keyboardOpen
    dismissKeyboard = { dismissed += 1 }
}

class KeyboardFirstScrollEffectTest {

    private fun releaseAt(velocity: Float, keyboardOpen: Boolean = true): Int {
        val dismissed = mutableListOf<Int>()
        val s = scroll(keyboardOpen, dismissed)
        s.gestureBegan()
        s.released(velocity)
        return dismissed.size
    }

    @Test
    fun `un defilement lent ou normal, dans les deux sens, laisse le clavier ouvert`() {
        listOf(0f, 200f, 1_200f, -200f, -1_200f).forEach { assertThat(releaseAt(it)).isEqualTo(0) }
    }

    @Test
    fun `un lance fort vers les anciens ferme le clavier, une fois`() {
        assertThat(releaseAt(3_000f)).isEqualTo(1)
    }

    @Test
    fun `un lance fort vers les recents ne ferme jamais le clavier`() {
        assertThat(releaseAt(-6_000f)).isEqualTo(0)
    }

    @Test
    fun `clavier ferme, un lance fort n'a rien a fermer`() {
        assertThat(releaseAt(6_000f, keyboardOpen = false)).isEqualTo(0)
    }

    @Test
    fun `le panneau d'ajout suit la meme regle, et rien ne se replie tant qu'il est ouvert`() {
        var open = true
        val s = ThreadChromeScroll(panelOpen = { open }, closePanel = { open = false })
        listOf(1_200f, -6_000f).forEach {
            s.gestureBegan()
            assertThat(s.chromeMayCollapse).isFalse()
            s.released(it)
        }
        assertThat(open).isTrue()

        s.gestureBegan()
        s.released(3_000f)
        assertThat(open).isFalse()
        assertThat(s.chromeMayCollapse).isFalse()
    }

    @Test
    fun `un geste commence clavier ouvert ne replie pas le chrome meme une fois le clavier parti`() {
        val s = scroll(keyboardOpen = true)
        s.gestureBegan()
        assertThat(s.chromeHidden).isFalse()

        s.released(6_000f)
        s.flingStarted(velocityY = 6_000f)

        assertThat(s.keyboardOpen).isFalse()
        assertThat(s.chromeMayCollapse).isFalse()
        assertThat(s.chromeHidden).isFalse()
    }

    @Test
    fun `le geste suivant clavier ferme replie le chrome`() {
        val s = scroll(keyboardOpen = true)
        s.gestureBegan()
        s.released(6_000f)

        s.gestureBegan()

        assertThat(s.chromeHidden).isTrue()
    }

    @Test
    fun `doigt leve le chrome revient quand la distance restante passe sous 160`() {
        val s = scroll(keyboardOpen = false)
        s.gestureBegan()
        s.gestureEnded()
        s.flingStarted(velocityY = 6_000f)
        assertThat(s.chromeHidden).isTrue()

        s.flingConsumed(deltaY = 100_000f)

        assertThat(s.chromeHidden).isFalse()
    }

    @Test
    fun `sans elan le chrome revient des que le doigt se leve`() {
        val s = scroll(keyboardOpen = false)
        s.gestureBegan()
        s.gestureEnded()
        s.flingStarted(velocityY = 0f)
        assertThat(s.chromeHidden).isFalse()
    }
}
