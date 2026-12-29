package me.meeshy.ui.component.focal

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.component.bubble.ReactionEntry
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FocalChipsBandTest {

    @get:Rule
    val compose = createComposeRule()

    private val inFrench = TranslationAction.Translate("fr", TranslationAction.State.READY)

    private fun show(state: FocalChipsBandState, actions: FocalChipsBandActions = FocalChipsBandActions()) {
        compose.setContent { MeeshyTheme { FocalChipsBand(state = state, accent = Color.Blue, actions = actions) } }
    }

    private fun state(
        reactions: List<ReactionEntry> = emptyList(),
        translation: TranslationAction = inFrench,
    ) = FocalChipsBandState(translation, reactions, timestampLabel = "Hier 18:30")

    @Test
    fun `sans rien a traduire la bande n offre aucun geste de langue`() {
        show(state(translation = TranslationAction.None), FocalChipsBandActions(onShowLanguage = {}))
        listOf("See in French", "Show original").forEach { phrase ->
            compose.onNodeWithContentDescription(phrase, useUnmergedTree = true).assertDoesNotExist()
            compose.onNodeWithText(phrase, useUnmergedTree = true).assertDoesNotExist()
        }
    }

    @Test
    fun `la bande montre le drapeau de la langue, sa phrase ne s ecrit pas`() {
        show(state(), FocalChipsBandActions(onShowLanguage = {}))
        compose.onNodeWithContentDescription("See in French").assertIsDisplayed()
        compose.onNodeWithText("See in French", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `le retour a l original montre le drapeau de la langue du message`() {
        show(state(translation = TranslationAction.ShowOriginal).copy(originalLanguage = "es"), FocalChipsBandActions(onShowLanguage = {}))
        compose.onNodeWithContentDescription("Show original").assertIsDisplayed()
        compose.onNodeWithText("Show original", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `l appui long du geste de traduction ouvre la feuille sans changer la langue`() {
        var details = 0
        val shown = mutableListOf<String?>()
        show(state(), FocalChipsBandActions(onShowLanguage = { shown += it }, onTranslationDetail = { details++ }))
        compose.onNodeWithContentDescription("See in French").performSemanticsAction(SemanticsActions.OnLongClick)
        assertThat(details).isEqualTo(1)
        assertThat(shown).isEmpty()
    }

    @Test
    fun `le bouton d'ajout d'une reaction est a gauche de la traduction et des reactions`() {
        show(state(reactions = listOf(ReactionEntry("👍", 2))), FocalChipsBandActions(onShowLanguage = {}))
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        val add = compose.onNodeWithContentDescription(context.getString(me.meeshy.ui.R.string.focal_focus_add_reaction)).fetchSemanticsNode()
        val right = add.boundsInRoot.right
        listOf(compose.onNodeWithContentDescription("See in French"), compose.onNodeWithContentDescription("👍 2")).forEach { node ->
            assertThat(node.fetchSemanticsNode().boundsInRoot.left).isAtLeast(right)
        }
    }

    @Test
    fun `un tap sur une reaction la bascule`() {
        val toggled = mutableListOf<String>()
        show(
            state(reactions = listOf(ReactionEntry("👍", 2, includesMe = true))),
            FocalChipsBandActions(onReactionToggle = { toggled += it }),
        )
        compose.onNodeWithContentDescription("👍 2").performClick()
        assertThat(toggled).containsExactly("👍")
    }

    @Test
    fun `un appui long sur une reaction ouvre qui a reagi sans la basculer`() {
        var who = 0
        val toggled = mutableListOf<String>()
        show(
            state(reactions = listOf(ReactionEntry("🔥", 1))),
            FocalChipsBandActions(onReactionToggle = { toggled += it }, onReactionWho = { who++ }),
        )
        compose.onNodeWithContentDescription("🔥 1").performTouchInput { longClick() }
        assertThat(who).isEqualTo(1)
        assertThat(toggled).isEmpty()
    }

    @Test
    fun `la puce de date ouvre les infos du message et le geste de traduction montre sa langue`() {
        var info = 0
        val tapped = mutableListOf<String?>()
        show(
            state(),
            FocalChipsBandActions(onMessageInfo = { info++ }, onShowLanguage = { tapped += it }),
        )
        compose.onNodeWithContentDescription("Hier 18:30").performClick()
        compose.onNodeWithContentDescription("See in French").performClick()
        assertThat(info).isEqualTo(1)
        assertThat(tapped).containsExactly("fr")
    }
}
