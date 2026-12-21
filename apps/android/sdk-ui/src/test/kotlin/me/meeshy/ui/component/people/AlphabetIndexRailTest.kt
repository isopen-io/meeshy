package me.meeshy.ui.component.people

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.friend.AlphabetIndex
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Le rail alphabétique (vue Amis v2, C1–C5) : une lettre touchée mène toujours à sa lettre remplie, TalkBack passe de l'une à l'autre. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AlphabetIndexRailTest {

    @get:Rule
    val compose = createComposeRule()

    private val selected = mutableListOf<String>()

    private fun show(filled: List<String>) {
        compose.setContent {
            MeeshyTheme {
                Box(Modifier.height(RAIL_HEIGHT.dp)) {
                    AlphabetIndexRail(filled = filled, onSelect = { selected += it })
                }
            }
        }
    }

    /** Le centre d'une lettre du rail, en part de sa hauteur. */
    private fun centerOf(letter: String): Float = (AlphabetIndex.LETTERS.indexOf(letter) + 0.5f) / AlphabetIndex.LETTERS.size

    private fun tap(letter: String) {
        compose.onNodeWithTag(AlphabetIndexRailTestTag).performTouchInput { click(Offset(centerX, height * centerOf(letter))) }
        compose.waitForIdle()
    }

    @Test
    fun `retoucher la lettre courante y ramene la liste encore, meme apres un defilement a la main`() {
        show(listOf("A", "M"))

        tap("M")
        tap("M")

        assertThat(selected).containsExactly("M", "M").inOrder()
    }

    @Test
    fun `une lettre sans entree mene a la suivante qui en a`() {
        show(listOf("A", "M"))

        tap("B")

        assertThat(selected).containsExactly("M")
    }

    @Test
    fun `TalkBack monte d'une lettre remplie a sa voisine`() {
        show(listOf("A", "M", "Z"))
        val rail = compose.onNodeWithTag(AlphabetIndexRailTestTag)

        rail.performSemanticsAction(SemanticsActions.SetProgress) { it(1f) }
        rail.performSemanticsAction(SemanticsActions.SetProgress) { it(1f) }

        assertThat(selected).containsExactly("A", "M").inOrder()
    }

    private companion object {
        /** 27 lettres de 16 dp : le rail à sa hauteur pleine. */
        const val RAIL_HEIGHT = 440
    }
}
