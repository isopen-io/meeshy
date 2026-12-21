package me.meeshy.app.stories

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** En plein écran le menu est masqué : TalkBack en sort par une action nommée, sans glissé (#21966). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h740dp")
class StoryNavigationActionsTest {
    @get:Rule val rule = createComposeRule()

    private val calls = mutableListOf<String>()

    private fun show(fullscreen: StoryFullscreenSession) = rule.setContent {
        Box(
            Modifier.size(100.dp).testTag("scene").storyNavigationActions(
                nextLabel = "Suivante",
                previousLabel = "Précédente",
                onNext = { calls += "next" },
                onPrevious = { calls += "previous" },
                exitFullscreenLabel = "Quitter le plein écran".takeIf { fullscreen.enabled },
                onExitFullscreen = { fullscreen.set(false) },
            ),
        )
    }

    private fun labels() = rule.onNodeWithTag("scene").fetchSemanticsNode().config
        .getOrNull(SemanticsActions.CustomActions).orEmpty()

    @Test
    fun `hors plein ecran la scene n'offre que suivante et precedente`() {
        show(StoryFullscreenSession())

        assertThat(labels().map { it.label }).containsExactly("Suivante", "Précédente").inOrder()
    }

    @Test
    fun `en plein ecran une action nommee en sort, par le chemin du glisse vers le bas`() {
        val fullscreen = StoryFullscreenSession().apply { set(true) }
        show(fullscreen)
        val exit = labels().single { it.label == "Quitter le plein écran" }

        assertThat(exit.action()).isTrue()

        assertThat(fullscreen.enabled).isFalse()
        assertThat(calls).isEmpty()
    }

    @Test
    fun `sortie du plein ecran l'action disparait`() {
        val fullscreen = StoryFullscreenSession().apply { set(true) }
        show(fullscreen)

        rule.runOnIdle { fullscreen.set(false) }

        assertThat(labels().map { it.label }).containsExactly("Suivante", "Précédente").inOrder()
    }
}
