package me.meeshy.sdk.model.reading.focal

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class KeyboardFirstScrollTest {

    private fun dismisses(velocity: Float, open: Boolean = true) =
        KeyboardFirstScroll.dismissesKeyboard(keyboardOpen = open, velocityTowardOlder = velocity)

    @Test
    fun `defiler vers les anciens, lentement ou normalement, laisse le clavier ouvert`() {
        listOf(0f, 200f, 1_200f, 2_499f).forEach { assertThat(dismisses(it)).isFalse() }
    }

    @Test
    fun `un lance fort vers les anciens ferme le clavier`() {
        listOf(2_500f, 6_000f).forEach { assertThat(dismisses(it)).isTrue() }
    }

    @Test
    fun `vers les recents, a toute vitesse, ou sans clavier, rien ne se ferme`() {
        listOf(-200f, -1_200f, -6_000f).forEach { assertThat(dismisses(it)).isFalse() }
        assertThat(dismisses(6_000f, open = false)).isFalse()
    }

    @Test
    fun `le chrome ne se replie pas si le clavier était ouvert au début du geste`() {
        assertThat(KeyboardFirstScroll.chromeMayCollapse(keyboardOpenAtGestureStart = true, keyboardOpen = false))
            .isFalse()
        assertThat(KeyboardFirstScroll.chromeMayCollapse(keyboardOpenAtGestureStart = false, keyboardOpen = true))
            .isFalse()
        assertThat(KeyboardFirstScroll.chromeMayCollapse(keyboardOpenAtGestureStart = false, keyboardOpen = false))
            .isTrue()
    }
}
