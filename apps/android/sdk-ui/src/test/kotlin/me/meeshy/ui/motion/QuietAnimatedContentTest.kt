package me.meeshy.ui.motion

import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #22542 — un contenu animé qui ne compose sa transition que pendant un changement : au repos il se peint tel quel ;
 * un changement de clé fait sortir l'ancien et entrer le nouveau, comme `AnimatedContent` ; un changement qui garde la
 * clé se peint sur place ; et un second changement s'anime encore.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class QuietAnimatedContentTest {

    @get:Rule
    val compose = createComposeRule()

    private data class Shown(val key: String, val text: String)

    private var shown by mutableStateOf(Shown("a", "Bonjour"))

    private fun show() {
        compose.setContent {
            QuietAnimatedContent(
                targetState = shown,
                contentKey = { it.key },
                transitionSpec = { fadeIn(tween(LONG_MILLIS)) togetherWith fadeOut(tween(LONG_MILLIS)) },
            ) { state -> Text(state.text) }
        }
        compose.waitForIdle()
    }

    private fun set(next: Shown) {
        shown = next
        Snapshot.sendApplyNotifications()
    }

    @Test
    fun `at rest the content is painted as is`() {
        show()

        compose.onAllNodesWithText("Bonjour").assertCountEquals(1)
    }

    @Test
    fun `a new key lets the old content leave while the new one enters, then only the new one remains`() {
        show()
        compose.mainClock.autoAdvance = false

        set(Shown("b", "Salut"))
        compose.mainClock.advanceTimeBy(LONG_MILLIS / 2L)
        assertBoth("Bonjour", "Salut")

        compose.mainClock.advanceTimeBy(LONG_MILLIS.toLong() * 2)
        compose.onAllNodesWithText("Bonjour").assertCountEquals(0)
        compose.onAllNodesWithText("Salut").assertCountEquals(1)
    }

    @Test
    fun `a change that keeps the key is painted in place`() {
        show()
        compose.mainClock.autoAdvance = false

        set(Shown("a", "Bonsoir"))
        compose.mainClock.advanceTimeByFrame()
        compose.mainClock.advanceTimeByFrame()

        compose.onAllNodesWithText("Bonjour").assertCountEquals(0)
        compose.onAllNodesWithText("Bonsoir").assertCountEquals(1)
    }

    @Test
    fun `a second change after the first one settled is animated again`() {
        show()
        compose.mainClock.autoAdvance = false
        set(Shown("b", "Salut"))
        compose.mainClock.advanceTimeBy(LONG_MILLIS.toLong() * 3)

        set(Shown("c", "Coucou"))
        compose.mainClock.advanceTimeBy(LONG_MILLIS / 2L)
        assertBoth("Salut", "Coucou")

        compose.mainClock.advanceTimeBy(LONG_MILLIS.toLong() * 2)
        compose.onAllNodesWithText("Salut").assertCountEquals(0)
        compose.onAllNodesWithText("Coucou").assertCountEquals(1)
    }

    private fun assertBoth(leaving: String, entering: String) {
        compose.onAllNodesWithText(leaving).assertCountEquals(1)
        compose.onAllNodesWithText(entering).assertCountEquals(1)
    }

    private companion object {
        const val LONG_MILLIS = 1000
    }
}
