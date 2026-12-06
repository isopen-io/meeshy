package me.meeshy.app.chat

import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * L'heure et les coches des rangées plates apparaissent pendant le défilement (loi des 900 ms) : leur opacité se lit
 * au dessin, et le basculement ne doit jamais recomposer le fil qui la fournit (#21924).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FlatMetaAlphaTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `l'heure apparait pendant le defilement et s'efface ensuite`() {
        var revealed by mutableStateOf(false)
        lateinit var alpha: () -> Float
        compose.setContent { alpha = rememberFlatMetaAlpha(revealed = { revealed }) }
        compose.waitForIdle()
        assertThat(alpha()).isEqualTo(0f)

        revealed = true
        compose.waitForIdle()
        assertThat(alpha()).isEqualTo(1f)

        revealed = false
        compose.waitForIdle()
        assertThat(alpha()).isEqualTo(0f)
    }

    @Test
    fun `reveler l'heure ne recompose pas le fil`() {
        var revealed by mutableStateOf(false)
        var compositions = 0
        compose.setContent {
            SideEffect { compositions += 1 }
            rememberFlatMetaAlpha(revealed = { revealed })
        }
        compose.waitForIdle()
        val settled = compositions

        revealed = true
        compose.waitForIdle()
        revealed = false
        compose.waitForIdle()

        assertThat(compositions).isEqualTo(settled)
    }
}
