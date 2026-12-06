package me.meeshy.ui.component.chrome

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #21994, #22018 — la zone que les disques ne recouvrent pas au repos se compose de plusieurs morceaux (la tête de la
 * liste, puis la première conversation) : son bas est celui du plus bas, et un morceau qui quitte l'écran s'en retire.
 */
class FloatingRestingHeadTest {

    @Test
    fun `sans rien de publie, aucune zone protegee`() {
        assertThat(FloatingRestingHead().bottomInWindow.isNaN()).isTrue()
    }

    @Test
    fun `la zone descend jusqu'au plus bas des morceaux publies`() {
        val head = FloatingRestingHead()
        head.publish(FloatingRestingHead.HEAD, 300f)
        head.publish(FloatingRestingHead.FIRST_ROW, 394f)
        assertThat(head.bottomInWindow).isEqualTo(394f)
    }

    @Test
    fun `un morceau qui sort au defilement se retire, l'autre reste`() {
        val head = FloatingRestingHead()
        head.publish(FloatingRestingHead.HEAD, 300f)
        head.publish(FloatingRestingHead.FIRST_ROW, 394f)
        head.clear(FloatingRestingHead.FIRST_ROW)
        assertThat(head.bottomInWindow).isEqualTo(300f)
        head.clear(FloatingRestingHead.HEAD)
        assertThat(head.bottomInWindow.isNaN()).isTrue()
    }
}
