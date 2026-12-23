package me.meeshy.ui.component.export

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #25967 — les surfaces couvertes se taisent tant qu'un atelier est ouvert, et reprennent au dernier fermé. */
class ImagerPresenceTest {

    @Test
    fun `it is open from the first workshop to the last`() {
        val presence = ImagerPresence()
        assertThat(presence.isOpen).isFalse()

        presence.entered()
        presence.entered()
        presence.left()
        assertThat(presence.isOpen).isTrue()

        presence.left()
        assertThat(presence.isOpen).isFalse()
    }

    @Test
    fun `a departure without an arrival does not swallow the next opening`() {
        val presence = ImagerPresence()
        presence.left()
        presence.entered()
        assertThat(presence.isOpen).isTrue()
    }
}
