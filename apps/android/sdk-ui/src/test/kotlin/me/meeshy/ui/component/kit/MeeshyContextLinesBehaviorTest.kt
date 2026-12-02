package me.meeshy.ui.component.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * K24 — les trois éléments RENDUS : ce que le lecteur d'écran lit, ce que le doigt déclenche, ce qui ne s'affiche jamais
 * (loi 13), le disque de la puce qui ne tient pas. Miroir des témoins de comportement de `MeeshyContextLinesTests` (iOS) ;
 * les lois et les vecteurs sont dans [MeeshyContextLinesTest].
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyContextLinesBehaviorTest {

    @get:Rule
    val compose = createComposeRule()

    private fun show(content: @Composable () -> Unit) {
        compose.setContent { MeeshyTheme(darkTheme = false) { content() } }
        compose.waitForIdle()
    }

    private fun hasRole(role: Role): SemanticsMatcher = SemanticsMatcher.expectValue(SemanticsProperties.Role, role)

    // region Ligne de son

    @Test
    fun `la ligne de son est un seul element nomme, bouton de sa feuille, et son toucher part une fois`() {
        var taps = 0
        show {
            MeeshyContextSoundLine(
                label = "Son de fond, Afro Sunset",
                title = "Afro Sunset · Awa",
                levels = listOf(0.2f, 0.8f),
                detail = "0:15",
                hint = "Ouvre le son",
                action = { taps++ },
            )
        }

        compose.onNodeWithContentDescription("Son de fond, Afro Sunset")
            .assertHasClickAction()
            .assert(hasRole(Role.Button))
            .performClick()
        compose.waitForIdle()

        assertThat(taps).isEqualTo(1)
        assertThat(onClickLabel("Son de fond, Afro Sunset")).isEqualTo("Ouvre le son")
        compose.onAllNodesWithText("Afro Sunset · Awa").assertCountEquals(0)
        compose.onAllNodesWithText("0:15").assertCountEquals(0)
    }

    @Test
    fun `sans action, la ligne est lue mais n'est ni bouton ni touchable`() {
        show { MeeshyContextSoundLine(label = "Message vocal", levels = emptyList(), detail = "0:12") }

        compose.onNodeWithContentDescription("Message vocal")
            .assertHasNoClickAction()
            .assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.Role))
    }

    @Test
    fun `une ligne de son sans titre, sans onde et sans duree n'existe pas`() {
        show {
            Column {
                MeeshyContextSoundLine(label = "Vide", title = "  ", detail = " ", action = {})
                MeeshyContextSoundLine(label = "Duree seule", detail = "0:12")
            }
        }

        compose.onAllNodesWithContentDescription("Vide").assertCountEquals(0)
        compose.onAllNodesWithContentDescription("Duree seule").assertCountEquals(1)
    }

    @Test
    fun `l'appui long avale le relacher et s'offre sous son nom`() {
        var taps = 0
        var longs = 0
        show {
            MeeshyContextSoundLine(
                label = "Son",
                title = "Afro Sunset",
                onLongPress = { longs++ },
                longPressLabel = "Retirer le son",
                action = { taps++ },
            )
        }

        compose.onNodeWithContentDescription("Son").performTouchInput { longClick(durationMillis = 800) }
        compose.waitForIdle()

        assertThat(longs).isEqualTo(1)
        assertThat(taps).isEqualTo(0)
        assertThat(longClickLabel("Son")).isEqualTo("Retirer le son")
    }

    @Test
    fun `sans action, l'appui long reste offert en action nommee au nom de l'element`() {
        var longs = 0
        show { MeeshyContextSoundLine(label = "Son", title = "Afro Sunset", onLongPress = { longs++ }) }

        compose.onNodeWithContentDescription("Son").assertHasNoClickAction()
        assertThat(longClickLabel("Son")).isEqualTo("Son")
        compose.onNodeWithContentDescription("Son").performTouchInput { longClick(durationMillis = 800) }
        compose.waitForIdle()

        assertThat(longs).isEqualTo(1)
    }

    @Test
    fun `desactivee, la ligne ne declenche rien`() {
        var taps = 0
        show { MeeshyContextSoundLine(label = "Son", title = "Afro Sunset", enabled = false, action = { taps++ }) }

        compose.onNodeWithContentDescription("Son").assertIsNotEnabled().performTouchInput { click() }
        compose.waitForIdle()

        assertThat(taps).isEqualTo(0)
    }

    @Test
    fun `un glyphe passe en leading n'est pas lu en plus du nom`() {
        show { MeeshyContextSoundLine(label = "Vocal", title = "Awa", leading = { Text("🎤") }) }

        compose.onAllNodesWithText("🎤").assertCountEquals(0)
        compose.onAllNodesWithContentDescription("Vocal").assertCountEquals(1)
    }

    // endregion

    // region Ligne de références

    @Test
    fun `chaque reference est un bouton de sa feuille, nomme par son nom dit, et les vides n'existent pas`() {
        val opened = mutableListOf<String>()
        show {
            MeeshyContextReferenceLine(
                label = "Références",
                references = listOf(
                    MeeshyContextReference(id = "vide", text = "  ", spokenLabel = "Vide", action = { opened += "vide" }),
                    MeeshyContextReference(id = "h", text = "#dakar", spokenLabel = "Hashtags : dakar", action = { opened += "h" }),
                    MeeshyContextReference(id = "a", text = "Avec @karim", spokenLabel = "Avec karim", action = { opened += "a" }),
                ),
            )
        }

        compose.onAllNodesWithContentDescription("Vide").assertCountEquals(0)
        compose.onNodeWithContentDescription("Références").assertExists()
        compose.onNodeWithContentDescription("Avec karim").assert(hasRole(Role.Button)).performClick()
        compose.onNodeWithContentDescription("Hashtags : dakar").performClick()
        compose.waitForIdle()

        assertThat(opened).containsExactly("a", "h").inOrder()
        compose.onAllNodesWithText("·").assertCountEquals(0)
        compose.onAllNodesWithText("#dakar").assertCountEquals(0)
    }

    @Test
    fun `une ligne de references sans texte utile n'existe pas`() {
        show {
            MeeshyContextReferenceLine(
                label = "Références",
                references = listOf(MeeshyContextReference(id = "x", text = " ", spokenLabel = "x")),
            )
        }

        compose.onAllNodesWithContentDescription("Références").assertCountEquals(0)
    }

    @Test
    fun `une reference sans action est lue, pas touchable`() {
        show {
            MeeshyContextReferenceLine(
                label = "Références",
                references = listOf(MeeshyContextReference(id = "l", text = "Ngor", spokenLabel = "Lieu : Ngor", systemImage = MeeshyIcons.Location)),
            )
        }

        compose.onNodeWithContentDescription("Lieu : Ngor").assertHasNoClickAction()
    }

    // endregion

    // region Puce

    @Test
    fun `la puce dit son nom, puis sa valeur, et rouvre sa feuille`() {
        var taps = 0
        show { MeeshyContextChip(label = "Audience", title = "Amis", systemImage = MeeshyIcons.GroupsFilled, detail = "3 prises", action = { taps++ }) }

        compose.onNodeWithContentDescription("Audience")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Amis, 3 prises"))
            .assert(hasRole(Role.Button))
            .performClick()
        compose.waitForIdle()

        assertThat(taps).isEqualTo(1)
        compose.onAllNodesWithText("Amis").assertCountEquals(0)
    }

    @Test
    fun `depliee, la puce se dit selectionnee ; repliee, rien n'est ajoute`() {
        show {
            Column {
                MeeshyContextChip(label = "Ouverte", title = "Amis", systemImage = MeeshyIcons.GroupsFilled, isExpanded = true, action = {})
                MeeshyContextChip(label = "Fermee", title = "Amis", systemImage = MeeshyIcons.GroupsFilled, isExpanded = false, action = {})
            }
        }

        compose.onNodeWithContentDescription("Ouverte").assert(SemanticsMatcher.expectValue(SemanticsProperties.Selected, true))
        compose.onNodeWithContentDescription("Fermee").assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.Selected))
    }

    @Test
    fun `le chrono n'est pas touchable et dit sa duree`() {
        show { MeeshyContextChip(label = "Durée", title = "", detail = "0:04", updatesFrequently = true, leading = { Text("●") }) }

        compose.onNodeWithContentDescription("Durée")
            .assertHasNoClickAction()
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "0:04"))
        compose.onAllNodesWithText("●").assertCountEquals(0)
    }

    @Test
    fun `une puce sans titre ni glyphe n'existe pas`() {
        show { MeeshyContextChip(label = "Vide", title = " ", action = {}) }

        compose.onAllNodesWithContentDescription("Vide").assertCountEquals(0)
    }

    @Test
    fun `un libelle qui ne tient pas laisse le disque a glyphe, dessine en 36`() {
        show {
            Box(Modifier.width(MeeshyControlSize.tapTarget)) {
                MeeshyContextChip(label = "Audience", title = "Amis proches et famille", systemImage = MeeshyIcons.GroupsFilled, action = {})
            }
        }

        val bounds = compose.onNodeWithContentDescription("Audience").getUnclippedBoundsInRoot()
        assertThat((bounds.right - bounds.left).value).isWithin(0.5f).of(MeeshyContextLinesRecipe.CHIP_HEIGHT.value)
    }

    @Test
    fun `la puce desactivee ne declenche rien`() {
        var taps = 0
        show { MeeshyContextChip(label = "Audience", title = "Amis", enabled = false, action = { taps++ }) }

        compose.onNodeWithContentDescription("Audience").assertIsNotEnabled().performTouchInput { click() }
        compose.waitForIdle()

        assertThat(taps).isEqualTo(0)
        assertThat(MeeshyContextLinesRecipe.CHIP_HEIGHT).isEqualTo(36.dp)
    }

    // endregion

    private fun onClickLabel(name: String): String? =
        compose.onNodeWithContentDescription(name).fetchSemanticsNode().config[SemanticsActions.OnClick].label

    private fun longClickLabel(name: String): String? =
        compose.onNodeWithContentDescription(name).fetchSemanticsNode().config[SemanticsActions.OnLongClick].label
}
