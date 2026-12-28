package me.meeshy.app.kernel

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.awaitCancellation
import me.meeshy.core.kernel.kept.KernelKeptAuthor
import me.meeshy.core.kernel.kept.KernelKeptCaption
import me.meeshy.core.kernel.kept.KernelKeptImage
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptOrigin
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Les photos d'un message gardé se chargent sans remplir la mémoire du téléphone, et disent quand elles ne se chargent pas. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelKeptPhotosTest {

    @get:Rule val compose = createComposeRule()

    private val asked = mutableListOf<String>()

    private fun photo(rank: Int, height: Long) = KernelKeptPiece(
        KernelKeptPiece.ORIGINAL, rank * 10L, 10, "image/png", name = "photo$rank", width = 1_600, height = height, alt = KernelKeptCaption("Photo $rank"),
    )

    private fun open(count: Int, height: Long, author: KernelKeptAuthor = KernelKeptAuthor("Awa"), read: KernelKeptRead) = compose.setContent {
        val message = KernelKeptMessage(
            keptAt = "2026-12-24T10:00:00.000Z", sentAt = "2026-12-22T09:30:00.000Z", messageType = "image",
            author = author, ref = KernelKeptOrigin("c1", "m1", wasE2EE = false), pieces = List(count) { photo(it, height) },
        )
        CompositionLocalProvider(LocalReduceMotion provides true) {
            MeeshyTheme {
                Box(Modifier.size(320.dp, 470.dp)) { KernelKeptMessageView(message, emptyList(), isDeposit = false, read = read, onOpen = {}) }
            }
        }
    }

    /** Le fil principal doit se reposer pour qu'une lecture rende son résultat : `waitUntil` seul ne l'y laisse jamais. */
    private fun eventually(condition: () -> Boolean) = compose.waitUntil(5_000) {
        compose.waitForIdle()
        condition()
    }

    private fun offersRetry() = compose.onAllNodesWithText("Try again").fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `at most two photos are read at once, however many are on screen`() {
        open(count = 6, height = 100) { piece, _ ->
            asked += piece.name.orEmpty()
            awaitCancellation()
        }
        compose.waitForIdle()

        assertThat(asked).containsExactly("photo0", "photo1")
    }

    @Test
    fun `a photo further down is read when it is scrolled to`() {
        open(count = 6, height = 6_400) { piece, _ ->
            asked += piece.name.orEmpty()
            KernelKeptBytes.Failed
        }
        eventually { "photo0" in asked }
        assertThat(asked).doesNotContain("photo5")

        compose.onNode(hasContentDescription("Photo 5") and hasClickAction()).performScrollTo()

        eventually { "photo5" in asked }
    }

    @Test
    fun `a photo that fails says so, and tries again on demand`() {
        val answers = ArrayDeque(listOf(KernelKeptBytes.Failed, KernelKeptBytes.Read(redPng())))
        open(count = 1, height = 800) { piece, _ ->
            asked += piece.name.orEmpty()
            answers.removeFirst()
        }
        eventually { offersRetry() }

        compose.onNodeWithText("Try again").performClick()

        eventually { asked.size == 2 && !offersRetry() }
    }

    @Test
    fun `a photo this phone cannot hold offers no retry that would fail again`() {
        open(count = 1, height = 800) { piece, _ -> KernelKeptBytes.TooHeavy.also { asked += piece.name.orEmpty() } }

        eventually { asked.size == 1 }
        compose.waitForIdle()

        assertThat(offersRetry()).isFalse()
    }

    private fun showsFace() = compose.onAllNodesWithTag(KEPT_PORTRAIT_TAG, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** #26550 : le visage gardé avec le message prend la place de sa première lettre. */
    @Test
    fun `the author shows the face kept with the message`() {
        open(count = 0, height = 0, author = KernelKeptAuthor("Awa", avatar = KernelKeptImage.of(redPng()))) { _, _ -> KernelKeptBytes.Failed }

        eventually { showsFace() }
    }

    @Test
    fun `an author kept without a face is still named, and no face is made up`() {
        open(count = 0, height = 0) { _, _ -> KernelKeptBytes.Failed }
        compose.waitForIdle()

        assertThat(compose.onAllNodesWithText("Awa", substring = true).fetchSemanticsNodes()).isNotEmpty()
        assertThat(showsFace()).isFalse()
    }
}
