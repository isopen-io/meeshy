package me.meeshy.sdk.model.scene

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class SceneTileCueTest {

    @Test
    fun `la page qui joue une scène sonore gardée muette dit son coupé`() {
        assertThat(SceneTileCue.of(playing = true, mutedSound = true, moves = true)).isEqualTo(SceneTileCue.Muted)
        assertThat(SceneTileCue.of(playing = true, mutedSound = true, moves = false)).isEqualTo(SceneTileCue.Muted)
    }

    @Test
    fun `une scène animée au repos porte le glyphe de lecture`() {
        assertThat(SceneTileCue.of(playing = false, mutedSound = false, moves = true)).isEqualTo(SceneTileCue.Play)
        assertThat(SceneTileCue.of(playing = false, mutedSound = true, moves = true)).isEqualTo(SceneTileCue.Play)
    }

    @Test
    fun `une scène fixe au repos ou une scène qui joue avec son son ne porte rien`() {
        assertThat(SceneTileCue.of(playing = false, mutedSound = false, moves = false)).isEqualTo(SceneTileCue.None)
        assertThat(SceneTileCue.of(playing = true, mutedSound = false, moves = true)).isEqualTo(SceneTileCue.None)
    }
}
