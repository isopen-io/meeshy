package me.meeshy.ui.component.bubble

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.intl.LocaleList
import androidx.compose.ui.unit.Density
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Ce que TalkBack trouve sur une rangée du fil (#26430) : la langue du texte, sa provenance, les gestes de la marque. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BubbleTranslationSpeechRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private val shown = mutableListOf<String?>()
    private var explored = 0
    private val callbacks = BubbleCallbacks(onShowLanguage = { shown += it }, onTranslate = { explored++ })

    private fun content(textLanguage: String?, translation: TranslationAction = TranslationAction.None, reactions: List<ReactionEntry> = emptyList()) =
        BubbleContent(
            messageId = "m1", text = "¿Quedamos?", isOutgoing = false, isTranslated = false, originalText = null, senderName = "Ana",
            showSenderName = false, isEdited = false, isDeleted = false, createdAtIso = "2026-12-27T07:48:00Z", isFirstInGroup = true,
            isLastInGroup = true, headsGroupIdentity = true, bearsGroupTranslation = true, translation = translation,
            originalLanguage = "es", textLanguage = textLanguage, reactions = reactions,
        )

    private fun show(content: BubbleContent, fontScale: Float = 1f) = compose.setContent {
        MeeshyTheme {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
                FocalFlatRow(content = content, accentColor = Color.Blue, callbacks = callbacks)
            }
        }
    }

    private val row = SemanticsMatcher.keyIsDefined(SemanticsProperties.StateDescription)

    @Test
    fun `un original d'une autre langue se lit et se dit dans la sienne`() {
        show(content("es"))
        val text = compose.onNodeWithText("¿Quedamos?", useUnmergedTree = true).fetchSemanticsNode().config[SemanticsProperties.Text].single()
        assertThat(text.spanStyles.mapNotNull { it.item.localeList }).contains(LocaleList("es"))
        val said = compose.onNode(row).fetchSemanticsNode().config[SemanticsProperties.StateDescription]
        assertThat(said).isEqualTo("in Spanish")
    }

    @Test
    fun `une traduction dit d'ou elle vient, et son texte garde la voix de l'interface`() {
        show(content("en", TranslationAction.ShowOriginal))
        val text = compose.onNodeWithText("¿Quedamos?", useUnmergedTree = true).fetchSemanticsNode().config[SemanticsProperties.Text].single()
        assertThat(text.spanStyles.mapNotNull { it.item.localeList }).isEmpty()
        assertThat(compose.onNode(row).fetchSemanticsNode().config[SemanticsProperties.StateDescription]).isEqualTo("translated from Spanish")
    }

    @Test
    fun `la rangee offre les deux gestes de la marque`() {
        show(content("es", TranslationAction.Translate("en", TranslationAction.State.READY)))
        val actions = compose.onNode(row).fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty()
        assertThat(actions.map { it.label }).containsExactly("See in English", "Explore languages").inOrder()
        compose.runOnIdle { actions.forEach { it.action() } }
        assertThat(shown).containsExactly("en")
        assertThat(explored).isEqualTo(1)
    }

    @Test
    fun `en grand texte, la marque passe au-dessus des reactions`() {
        show(content("es", TranslationAction.Translate("en", TranslationAction.State.READY), listOf(ReactionEntry("🎉", 2, false))), fontScale = 2f)
        val mark = compose.onNodeWithContentDescription("See in English", useUnmergedTree = true).getUnclippedBoundsInRoot()
        val reaction = compose.onNode(hasText("🎉", substring = true), useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertThat(mark.bottom.value).isAtMost(reaction.top.value + 1f)
    }
}
