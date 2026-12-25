package me.meeshy.ui.component.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.LocalReduceMotion
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #23090 — la pastille des onglets voyage de l'ancienne courante à la nouvelle, et change de place d'un coup sous « réduire les animations ». */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "mdpi")
class MeeshyChipGlideTest {

    @get:Rule
    val compose = createComposeRule()

    private val chips = listOf("a", "b", "c").map { MeeshyChip(id = it, title = it) }
    private var current by mutableStateOf("a")
    private var glide: ChipGlide<String>? = null

    private fun show(reduceMotion: Boolean) {
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides reduceMotion) {
                val shown = requireNotNull(rememberChipGlide(true, chips, setOf(current)))
                glide = shown
                val color = remember { mutableStateOf(Color.Red) }
                Row(shown.rowModifier(color)) { chips.forEach { Box(shown.measured(it.id).size(50.dp, 20.dp)) } }
            }
        }
        compose.waitForIdle()
    }

    /** Horloge tenue par le test : personne ne publie l'écriture à sa place. */
    private fun choose(id: String) {
        compose.runOnUiThread {
            current = id
            Snapshot.sendApplyNotifications()
        }
    }

    private val left: Float get() = requireNotNull(glide).pill.left

    @Test
    fun `la pastille se pose sur la courante sans traverser la rangee, puis glisse vers la suivante`() {
        show(reduceMotion = false)
        assertThat(left).isEqualTo(0f)
        assertThat(requireNotNull(glide).pill.width).isEqualTo(50f)

        compose.mainClock.autoAdvance = false
        choose("c")
        compose.mainClock.advanceTimeBy(100)
        assertThat(left).isGreaterThan(0f)
        assertThat(left).isLessThan(100f)

        compose.mainClock.autoAdvance = true
        compose.waitForIdle()
        assertThat(left).isEqualTo(100f)
    }

    @Test
    fun `sous reduire les animations, la pastille change de place d'un coup`() {
        show(reduceMotion = true)

        compose.mainClock.autoAdvance = false
        choose("c")
        compose.mainClock.advanceTimeBy(50)

        assertThat(left).isEqualTo(100f)
    }
}
